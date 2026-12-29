package dev.slimevr.diagnostics.serial

import dev.slimevr.diagnostics.wire.SmolRfTestError
import dev.slimevr.diagnostics.wire.SmolRfTestStage
import java.nio.charset.StandardCharsets
import java.util.concurrent.CancellationException
import java.util.concurrent.ThreadLocalRandom
import java.util.concurrent.TimeUnit

internal class SmolRfRunner(private val clock: SerialClock) {
	private val packetCount = 100
	private val livePacketCount = 50
	private val liveRate = 100
	private val guidePrepareMs = 3000
	private val guideMeasureMs = 5000
	private val guidePacketCount = 25
	private val guideRoundBudgetMs = 400

	fun run(
		portA: SerialLink,
		portB: SerialLink,
		boardA: SmolRfBoard,
		boardB: SmolRfBoard,
		mode: SmolRfMode,
		debug: SmolRfDebugLog,
		isStopped: () -> Boolean,
		onUpdate: (SmolRfUpdate) -> Unit,
	): SmolRfResult? {
		val a = Session(portA, "A", debug, isStopped)
		val b = Session(portB, "B", debug, isStopped)
		try {
			a.open()
			b.open()
			clock.sleep(250)
			val settingsA = a.readSettings(boardA, mode != SmolRfMode.QUICK)
			val settingsB = b.readSettings(boardB, mode != SmolRfMode.QUICK)
			if (settingsA.channel != settingsB.channel || settingsA.power != settingsB.power) {
				throw SmolRfFailure(SmolRfTestError.RADIO_SETTINGS)
			}
			// Pre-0.3.1 responders only send empty ACKs. A strict initiator
			// cannot measure the return link reliably against such a peer.
			if (mode != SmolRfMode.QUICK) {
				if (settingsA.strictAck && !settingsB.ackRssi) b.fail(SmolRfTestError.LIVE_FIRMWARE)
				if (settingsB.strictAck && !settingsA.ackRssi) a.fail(SmolRfTestError.LIVE_FIRMWARE)
			}
			a.preflight(settingsA)
			b.preflight(settingsB)
			val run = ThreadLocalRandom.current().nextInt(1, Int.MAX_VALUE - 1)
			debug.record(
				"radio_ready", "first_run" to run, "channel" to settingsA.channel, "tx_dbm" to settingsA.power,
				"ack_rssi" to (settingsA.ackRssi && settingsB.ackRssi),
			)
			if (mode.placements.isNotEmpty()) {
				runGuided(a, b, run, mode.placements, isStopped, onUpdate)
				return null
			}
			if (mode == SmolRfMode.LIVE) streamRoundTrips(a, b, run, settingsA.ackRssi && settingsB.ackRssi, onUpdate)
			onUpdate(SmolRfUpdate(SmolRfTestStage.A_TO_B))
			val aToB = testDirection(a, b, run)
			onUpdate(SmolRfUpdate(SmolRfTestStage.B_TO_A))
			val bToA = testDirection(b, a, run + 1)
			return SmolRfResult(aToB, bToA)
		} finally {
			try {
				b.close()
			} finally {
				a.close()
			}
		}
	}

	private fun streamRoundTrips(
		a: Session,
		b: Session,
		firstRun: Int,
		ackRssi: Boolean,
		onUpdate: (SmolRfUpdate) -> Unit,
	): Nothing {
		var run = firstRun
		var previous: SmolRfResult? = null
		val count = if (ackRssi) livePacketCount else livePacketCount / 2
		while (true) {
			val forward = testRoundTrip(a, b, run, count)
			val current = if (ackRssi) {
				forward
			} else {
				// Older firmware reports RSSI only on the receiving board. Swap their roles
				// for a reverse RSSI sample, while keeping the counters for A's round trips.
				val reverse = testRoundTrip(b, a, run + 1, count)
				forward.copy(bToA = forward.bToA.copy(rssiDbm = reverse.aToB.rssiDbm))
			}
			val last = previous
			val sample = if (last == null) current else SmolRfResult(
				current.aToB.withPreviousCounts(last.aToB),
				current.bToA.withPreviousCounts(last.bToA),
			)
			onUpdate(SmolRfUpdate(SmolRfTestStage.LIVE, sample))
			previous = current
			run = if (run >= Int.MAX_VALUE - 2) 1 else run + 2
		}
	}

	private fun SmolRfDirection.withPreviousCounts(previous: SmolRfDirection) =
		copy(sent = previous.sent + sent, received = previous.received + received)

	private fun runGuided(
		a: Session,
		b: Session,
		firstRun: Int,
		placements: List<Int>,
		isStopped: () -> Boolean,
		onUpdate: (SmolRfUpdate) -> Unit,
	) {
		var run = firstRun
		for (step in placements) {
			val prepareUntil = clock.nanoTime() + TimeUnit.MILLISECONDS.toNanos(guidePrepareMs.toLong())
			onUpdate(SmolRfUpdate(SmolRfTestStage.GUIDE_PREPARE, guideStep = step, remainingMs = guidePrepareMs))
			waitUntil(prepareUntil, isStopped)

			val measureUntil = clock.nanoTime() + TimeUnit.MILLISECONDS.toNanos(guideMeasureMs.toLong())
			val aToB = mutableListOf<SmolRfDirection>()
			val bToA = mutableListOf<SmolRfDirection>()
			var startFromA = true
			fun result() = SmolRfResult(summarize(aToB), summarize(bToA))
			onUpdate(SmolRfUpdate(SmolRfTestStage.GUIDE_MEASURE, guideStep = step, remainingMs = guideMeasureMs))
			while (remainingMs(measureUntil) >= guideRoundBudgetMs) {
				val sender = if (startFromA) a else b
				val receiver = if (startFromA) b else a
				val direction = if (startFromA) aToB else bToA
				val round = run
				run = if (run == Int.MAX_VALUE) 1 else run + 1
				val sample = try {
					testRoundTrip(sender, receiver, round, guidePacketCount, step, measureUntil).aToB
				} catch (_: GuideWindowEnded) {
					sender.record("guide_round_cutoff", "guide_step" to step, "run" to round)
					sender.send("RF STOP")
					receiver.send("RF STOP")
					break
				}
				direction.add(sample)
				onUpdate(
					SmolRfUpdate(
						SmolRfTestStage.GUIDE_MEASURE, result(), step, remainingMs(measureUntil),
						guideSampleAToB = sample.takeIf { startFromA }, guideSampleBToA = sample.takeUnless { startFromA },
					),
				)
				startFromA = !startFromA
			}
			waitUntil(measureUntil, isStopped)
			onUpdate(SmolRfUpdate(SmolRfTestStage.GUIDE_STEP_COMPLETE, result(), step))
		}
	}

	private class GuideWindowEnded : Exception()

	private fun remainingMs(deadline: Long) = TimeUnit.NANOSECONDS.toMillis((deadline - clock.nanoTime()).coerceAtLeast(0)).toInt()

	private fun waitUntil(deadline: Long, isStopped: () -> Boolean) {
		while (true) {
			if (isStopped()) throw CancellationException()
			val remaining = deadline - clock.nanoTime()
			if (remaining <= 0) return
			clock.sleep(minOf(50L, TimeUnit.NANOSECONDS.toMillis(remaining) + 1))
		}
	}

	private fun summarize(rounds: List<SmolRfDirection>): SmolRfDirection {
		val withSignal = rounds.filter { it.rssiDbm != null }
		val signalPackets = withSignal.sumOf { it.received }
		val rssi = if (signalPackets > 0) {
			(withSignal.sumOf { it.rssiDbm!!.toDouble() * it.received } / signalPackets).toFloat()
		} else {
			null
		}
		return SmolRfDirection(rounds.sumOf { it.sent }, rounds.sumOf { it.received }, rssi)
	}

	private fun testRoundTrip(
		a: Session,
		b: Session,
		run: Int,
		count: Int,
		guideStep: Int = 0,
		measureUntil: Long? = null,
	): SmolRfResult {
		b.send("RF ECHO $run $count")
		b.waitFor("READY", run, "echo", measureUntil = measureUntil)
		a.send("RF PING $run $count $liveRate")
		a.waitFor("READY", run, "ping", measureUntil = measureUntil)
		val tx = a.result(run, "ping", count, measureUntil = measureUntil)
		val echoed = tx["echoed"]?.toIntOrNull()
		if (tx["status"] != "ok" || tx["sent"]?.toIntOrNull() != count || echoed == null || echoed !in 0..count) {
			a.fail(SmolRfTestError.TEST_FAILED)
		}
		b.send("RF FINISH $run")
		val rx = b.result(run, "echo", count, measureUntil = measureUntil)
		if (measureUntil != null && clock.nanoTime() >= measureUntil) throw GuideWindowEnded()
		val received = rx["received"]?.toIntOrNull()
		if (rx["status"] != "ok" || received == null || received !in echoed..count) {
			b.fail(SmolRfTestError.TEST_FAILED)
		}
		val forwardRssi = rx["rssi_dbm"]?.toFloatOrNull()?.takeIf { it.isFinite() && received > 0 }
		val returnRssi = tx["rssi_dbm"]?.toFloatOrNull()?.takeIf { it.isFinite() && echoed > 0 }
		return SmolRfResult(
			SmolRfDirection(count, received, forwardRssi),
			SmolRfDirection(received, echoed, returnRssi),
		).also { result ->
			a.record(
				"rf_round", "run" to run, "mode" to "round_trip",
				"guide_step" to guideStep.takeIf { it != 0 },
				"forward" to SmolRfDebugLog.direction(result.aToB), "return" to SmolRfDebugLog.direction(result.bToA),
			)
		}
	}

	private fun testDirection(sender: Session, receiver: Session, run: Int): SmolRfDirection {
		receiver.send("RF RX $run $packetCount")
		receiver.waitFor("READY", run, "rx")
		sender.send("RF TX $run $packetCount")
		sender.waitFor("READY", run, "tx")
		val tx = sender.result(run, "tx", packetCount, packetCount * 10L + 4500)
		if (tx["status"] != "ok" || tx["expected"]?.toIntOrNull() != packetCount || tx["sent"]?.toIntOrNull() != packetCount) {
			sender.fail(SmolRfTestError.TEST_FAILED)
		}
		clock.sleep(80)
		receiver.send("RF FINISH $run")
		val rx = receiver.result(run, "rx", packetCount)
		val received = rx["received"]?.toIntOrNull()
		if (rx["status"] != "ok" || rx["expected"]?.toIntOrNull() != packetCount || received == null || received !in 0..packetCount) {
			receiver.fail(SmolRfTestError.TEST_FAILED)
		}
		val rssi = rx["rssi_dbm"]?.toFloatOrNull()?.takeIf { it.isFinite() }
		return SmolRfDirection(packetCount, received, rssi).also { result ->
			sender.record("rf_round", "run" to run, "mode" to "one_way", "forward" to SmolRfDebugLog.direction(result))
		}
	}

	private data class RadioSettings(
		val channel: Int,
		val power: Int,
		val ackRssi: Boolean,
		val strictAck: Boolean,
		val selftest: Boolean,
		val state: String?,
	)

	private inner class Session(
		private val port: SerialLink,
		private val board: String,
		private val debug: SmolRfDebugLog,
		private val isStopped: () -> Boolean,
	) {
		private val buffer = ByteArray(512)
		private val pending = StringBuilder()
		private val replies = ArrayDeque<String>()
		private var verified = false
		private var opened = false
		private var resultQuery = false

		fun record(event: String, vararg fields: Pair<String, Any?>) {
			debug.record(event, "board" to board, "port" to port.info.systemPortName, *fields)
		}

		fun open() {
			checkStopped()
			record("serial_open", "baud" to 115200)
			if (!port.openPort()) fail(SmolRfTestError.PORT_BUSY)
			opened = true
			record("serial_opened", "dtr" to port.setDTR(), "rts" to port.setRTS())
		}

		fun readSettings(board: SmolRfBoard, live: Boolean): RadioSettings {
			port.flushIOBuffers()
			send("info")
			val info = waitFor("INFO", timeoutError = SmolRfTestError.FIRMWARE)
			record("radio_info", "fields" to info)
			val deviceId = info["device"]
			val channel = info["channel"]?.toIntOrNull()
			val power = info["tx_dbm"]?.toIntOrNull()
			if (info["protocol"] != "1" || info["pps"] != "100" ||
				(info["max_count"]?.toIntOrNull() ?: 0) < packetCount ||
				channel == null || power == null || deviceId.isNullOrBlank() || deviceId == "unknown"
			) fail(SmolRfTestError.FIRMWARE)
			if (!board.serial.isNullOrBlank() && !deviceId.equals(board.serial, ignoreCase = true)) {
				fail(SmolRfTestError.DEVICE_MISSING)
			}
			debug.reportedSerials[this.board] = deviceId.uppercase()
			if (live) {
				if (info["echo"] != "1" || (info["max_echo_pps"]?.toIntOrNull() ?: 0) < liveRate) {
					fail(SmolRfTestError.LIVE_FIRMWARE)
				}
			}
			if (info["radio"] == "off") fail(SmolRfTestError.RADIO_SETTINGS)
			resultQuery = info["result_query"] == "1"
			verified = true
			return RadioSettings(
				channel, power, info["ack_rssi"] == "1", info["strict_ack"] == "1",
				info["selftest"] == "1", info["state"],
			)
		}

		fun preflight(settings: RadioSettings) {
			if (!settings.selftest) return
			// Both ports are exclusively held and their identities verified.
			if (settings.state in listOf("ping", "echo", "rx", "tx")) {
				record("rf_recover_session", "previous_role" to settings.state)
				send("RF STOP")
			}
			send("selftest")
			val check = waitFor("SELFTEST")
			record("rf_selftest", "fields" to check)
			when {
				check["radio"] == "off" -> fail(SmolRfTestError.RADIO_SETTINGS)
				check["radio"] == "failed" -> fail(SmolRfTestError.RADIO_INIT)
				check["status"] != "ok" || check["chip"] != "ok" ||
					check["usb"] != "ok" || check["radio"] != "ok" -> fail(SmolRfTestError.SELFTEST)
			}
		}

		fun result(
			run: Int,
			role: String,
			count: Int,
			timeoutMs: Long = 2500,
			measureUntil: Long? = null,
		): Map<String, String> {
			val fields = waitFor("RESULT", run, role, timeoutMs, measureUntil = measureUntil)
			if (fields["expected"]?.toIntOrNull() != count) fail(SmolRfTestError.TEST_FAILED)
			if (fields.containsKey("invalid") || fields["status"] != "ok") {
				record("rf_diagnostics", "fields" to fields)
			}
			if (fields["status"] == "overflow" || (fields["overflow"]?.toIntOrNull() ?: 0) > 0 ||
				(fields["fifo_full"]?.toIntOrNull() ?: 0) > 0
			) fail(SmolRfTestError.RX_OVERFLOW)
			if ((fields["rejected_ack"]?.toIntOrNull() ?: 0) > 0) fail(SmolRfTestError.ACK_MISMATCH)
			return fields
		}

		fun send(command: String) {
			checkStopped()
			if (!write(command)) fail(SmolRfTestError.DISCONNECTED)
		}

		private fun write(command: String): Boolean {
			val bytes = "$command\n".encodeToByteArray()
			record("serial_tx", "text" to "$command\n", "bytes" to bytes.size)
			val written = port.writeBytes(bytes)
			if (written != bytes.size) record("serial_write_failed", "expected" to bytes.size, "written" to written)
			return written == bytes.size
		}

		fun waitFor(
			kind: String,
			run: Int? = null,
			role: String? = null,
			timeoutMs: Long = 2500,
			timeoutError: Int = SmolRfTestError.TIMEOUT,
			measureUntil: Long? = null,
		): Map<String, String> {
			var deadline = clock.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
			var queried = false
			while (true) {
				checkStopped()
				if (measureUntil != null && clock.nanoTime() >= measureUntil) throw GuideWindowEnded()
				while (replies.isNotEmpty()) {
					val line = replies.removeFirst()
					if (line.startsWith("RF ERROR ")) {
						fail(
							when {
								kind == "INFO" -> SmolRfTestError.FIRMWARE
								line.startsWith("RF ERROR code=radio_init") -> SmolRfTestError.RADIO_INIT
								line.startsWith("RF ERROR code=radio_off") -> SmolRfTestError.RADIO_SETTINGS
								queried && line.startsWith("RF ERROR code=unknown_run") -> timeoutError
								else -> SmolRfTestError.TEST_FAILED
							},
						)
					}
					if (!line.startsWith("RF $kind ")) continue
					val fields = line.split(' ').drop(2).mapNotNull { item ->
						val parts = item.split('=', limit = 2)
						if (parts.size == 2) parts[0] to parts[1] else null
					}.toMap()
					if (run == null || (fields["run"]?.toIntOrNull() == run && fields["role"] == role)) {
						if (queried) record("rf_result_recovered", "run" to run, "role" to role)
						return fields
					}
				}
				if (clock.nanoTime() >= deadline) {
					if (!resultQuery || kind != "RESULT" || run == null || queried) break
					// Never transmit a second measurement. Only recover this run's
					// cached result, within the original five-second guide window.
					queried = true
					record("rf_result_query", "run" to run, "role" to role)
					pending.clear()
					send("RF RESULT $run")
					deadline = clock.nanoTime() + TimeUnit.MILLISECONDS.toNanos(600)
				}
				val available = port.bytesAvailable()
				if (available < 0) {
					record("serial_read_failed", "operation" to "available", "result" to available)
					fail(SmolRfTestError.DISCONNECTED)
				}
				val count = if (available > 0) port.readBytes(buffer, minOf(available, buffer.size)) else 0
				if (count < 0) {
					record("serial_read_failed", "operation" to "read", "result" to count)
					fail(SmolRfTestError.DISCONNECTED)
				}
				if (count == 0) {
					clock.sleep(10)
					continue
				}
				// Latin-1 maps each byte to one character, including partial lines and non-ASCII data.
				record("serial_rx", "text" to String(buffer, 0, count, StandardCharsets.ISO_8859_1), "bytes" to count)
				for (index in 0 until count) {
					val char = buffer[index].toInt().toChar()
					if (char == '\n') {
						replies.add(pending.toString().trim())
						pending.clear()
					} else if (pending.length < 2048) {
						pending.append(char)
					}
				}
			}
			record("wait_timeout", "reply" to kind, "run" to run, "role" to role, "timeout_ms" to timeoutMs)
			fail(timeoutError)
		}

		fun fail(reason: Int): Nothing {
			record("board_error", "error" to SmolRfTestError.name(reason))
			throw SmolRfFailure(reason, port.info.systemPortName)
		}

		private fun checkStopped() {
			if (isStopped()) throw CancellationException()
		}

		fun close() {
			if (!opened) return
			try {
				if (verified && port.isOpen) write("RF STOP")
			} finally {
				record("serial_closed", "ok" to port.closePort())
			}
		}
	}
}
