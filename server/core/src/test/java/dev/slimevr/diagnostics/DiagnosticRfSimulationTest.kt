package dev.slimevr.diagnostics

import dev.slimevr.diagnostics.serial.*
import dev.slimevr.diagnostics.wire.SmolRfTestError
import dev.slimevr.diagnostics.wire.SmolRfTestStage
import java.util.concurrent.CancellationException
import kotlin.test.*

class DiagnosticRfSimulationTest {
	private val clock = VirtualSerialClock()
	private val a = SimulatedPort("COM3", "AAA")
	private val b = SimulatedPort("COM4", "BBB")
	private val service = DiagnosticSerialService(Any(), { false }, { listOf(a, b) }, clock = clock)
	private var stopped = false

	private fun configure(port: SimulatedPort, signal: Int, channel: Int = 84, ack: Boolean = true) {
		var pending = ""
		var count = 0
		port.reply = { command ->
			val words = command.split(" ")
			val run = words.getOrNull(2)
			when (words.getOrNull(1)) {
				null -> {
					check(command == "info")
					"RF INFO protocol=1 pps=100 max_count=100 device=${port.info.usbInfo!!.serialNumber} " +
						"channel=$channel tx_dbm=0 echo=1 max_echo_pps=100 ack_rssi=${if (ack) 1 else 0}"
				}
				"RX", "ECHO" -> {
					pending = words[1].lowercase()
					count = words[3].toInt()
					"RF READY run=$run role=$pending"
				}
				"TX", "PING" -> {
					val role = words[1].lowercase()
					val sent = words[3].toInt()
					clock.sleep(10L * sent)
					val strength = if (ack) " rssi_dbm=$signal" else ""
					"RF READY run=$run role=$role\nRF RESULT run=$run role=$role status=ok " +
						"expected=$sent sent=$sent echoed=$sent$strength"
				}
				"FINISH" -> "RF RESULT run=$run role=$pending status=ok expected=$count received=$count rssi_dbm=$signal"
				"STOP" -> ""
				else -> error("Unexpected command $command")
			}
		}
	}

	private fun runRadio(mode: SmolRfMode, update: (SmolRfUpdate) -> Unit = {}) = SmolRfDebugLog(99).use { log ->
		service.runSmolRfTest(SmolRfBoard("COM3", "AAA"), SmolRfBoard("COM4", "BBB"), mode, log, { stopped }, update)
	}

	private fun assertReleased() {
		assertFalse(a.isOpen || b.isOpen)
		assertFalse(service.consoles.busy("COM3") || service.consoles.busy("COM4"))
	}

	private fun universal(
		port: SimulatedPort,
		state: String = "idle",
		check: String = "RF SELFTEST status=ok chip=ok usb=ok radio=ok detail=0",
		adapt: (String, String) -> String = { _, reply -> reply },
	) {
		configure(port, -37, channel = 40)
		val base = port.reply
		port.reply = { command ->
			val response = when (command) {
				"info" -> base(command) + " radio=on strict_ack=1 selftest=1 result_query=1 state=$state"
				"selftest" -> check
				else -> if (command.startsWith("RF RESULT ")) "" else base(command)
			}
			adapt(command, response)
		}
	}

	@Test
	fun universalClearsStaleSessionAndSupportsUnmodifiedAckRssiPeer() {
		universal(a, state = "echo")
		configure(b, -27, channel = 40)
		runRadio(SmolRfMode.SCREENING)
		assertEquals(listOf("info", "RF STOP", "selftest"), a.commands.take(3))
		assertFalse("selftest" in b.commands)
		assertReleased()
	}

	@Test
	fun oldEmptyAckPeerRequiresUpgradeForStrictRoundTripsButNotQuickMode() {
		universal(a)
		configure(b, -28, channel = 40, ack = false)
		assertEquals(SmolRfTestError.LIVE_FIRMWARE, assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.LIVE) }.reason)
		assertNotNull(runRadio(SmolRfMode.QUICK))
		assertReleased()
	}

	@Test
	fun selftestFailuresDoNotStartTransmissions() {
		for ((check, reason) in listOf(
			"RF SELFTEST status=failed chip=ok usb=ok radio=failed detail=-5" to SmolRfTestError.RADIO_INIT,
			"RF SELFTEST status=failed chip=failed usb=ok radio=ok detail=0" to SmolRfTestError.SELFTEST,
			"RF SELFTEST status=ok usb=ok radio=ok" to SmolRfTestError.SELFTEST,
		)) {
			universal(a)
			universal(b, check = check)
			val failure = assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.QUICK) }
			assertEquals(reason, failure.reason)
			assertEquals("COM4", failure.port)
			assertTrue((a.commands + b.commands).all { it in listOf("info", "selftest", "RF STOP") })
			assertReleased()
		}
	}

	@Test
	fun recoverOneLostResultWithoutExtraTransmissionsOrDuplicateRounds() {
		for (lostRole in listOf("ping", "echo", "rx", "tx")) {
			a.commands.clear()
			b.commands.clear()
			var lost: String? = null
			var run = ""
			universal(a) { cmd, response ->
				when {
					cmd.startsWith("RF RESULT ") -> {
						assertEquals("RF RESULT $run", cmd)
						"RF RESULT run=0 role=$lostRole status=overflow\n" + assertNotNull(lost)
					}
					lost == null && response.contains("RF RESULT ") && response.contains("role=$lostRole ") -> {
						lost = response.substringAfterLast('\n')
						run = cmd.split(' ')[2]
						response.substringBefore("RF RESULT ")
					}
					else -> response
				}
			}
			universal(b)
			val quick = lostRole == "rx" || lostRole == "tx"
			var completed = 0
			runRadio(if (quick) SmolRfMode.QUICK else SmolRfMode.SCREENING) {
				if (it.stage == SmolRfTestStage.GUIDE_STEP_COMPLETE) completed++
			}
			assertEquals(if (quick) 0 else 3, completed)
			assertEquals(1, a.commands.count { it == "RF RESULT $run" })
			assertEquals(1, (a.commands + b.commands).count { it.startsWith("RF PING $run ") || it.startsWith("RF TX $run ") })
			assertReleased()
		}
	}

	@Test
	fun repeatedTimeoutIsBoundedAndDoesNotReplayTheTest() {
		universal(a) { _, response -> response.substringBefore("RF RESULT ") }
		universal(b)
		val ex = assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.LIVE) }
		assertEquals(SmolRfTestError.TIMEOUT, ex.reason)
		assertEquals(1, a.commands.count { it.startsWith("RF RESULT ") })
		assertEquals(1, a.commands.count { it.startsWith("RF PING ") })
		assertTrue(clock.ms < 5000)
		assertReleased()
	}

	@Test
	fun boardErrorsCannotTurnIntoAnAntennaGrade() {
		for ((suffix, error) in listOf(
			"overflow=2" to SmolRfTestError.RX_OVERFLOW,
			"fifo_full=1" to SmolRfTestError.RX_OVERFLOW,
			"rejected_ack=1" to SmolRfTestError.ACK_MISMATCH,
			"expected=999" to SmolRfTestError.TEST_FAILED,
		)) {
			universal(a) { command, reply -> if (command.startsWith("RF PING ")) "$reply $suffix" else reply }
			universal(b)
			assertEquals(error, assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.GUIDED) }.reason)
			assertReleased()
		}
		universal(a) { command, reply ->
			if (command.startsWith("RF PING ")) "RF ERROR code=radio_init detail=-34" else reply
		}
		assertEquals(SmolRfTestError.RADIO_INIT, assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.LIVE) }.reason)
		assertReleased()
	}

	@Test
	fun threeThenSixThenThreeKeepSeparateWindowsAndBothDirections() {
		configure(a, -37)
		configure(b, -31)
		for (mode in listOf(SmolRfMode.SCREENING, SmolRfMode.GUIDED, SmolRfMode.SCREENING)) {
			val steps = mutableListOf<Int>()
			var started = 0L
			var measuring = 0L
			runRadio(mode) { update ->
				when (update.stage) {
					SmolRfTestStage.GUIDE_PREPARE -> {
						started = clock.ms
						assertEquals(3000, update.remainingMs)
						assertTrue(service.readSmolFirmware("COM4", "BBB", "first").portBusy)
					}
					SmolRfTestStage.GUIDE_MEASURE -> if (update.result == null) {
						measuring = clock.ms
						assertTrue(measuring - started in 3000L..3001L)
						assertEquals(5000, update.remainingMs)
					}
					SmolRfTestStage.GUIDE_STEP_COMPLETE -> {
						assertTrue(clock.ms - measuring in 5000L..5001L)
						steps.add(update.guideStep)
						val result = assertNotNull(update.result)
						assertEquals(-31f, result.aToB.rssiDbm)
						assertEquals(-37f, result.bToA.rssiDbm)
						assertTrue(result.aToB.received > 0 && result.bToA.received > 0)
					}
				}
			}
			assertEquals(if (mode == SmolRfMode.SCREENING) listOf(2, 5, 6) else (1..6).toList(), steps)
			assertEquals("RF STOP", a.commands.last())
			assertEquals("RF STOP", b.commands.last())
			assertReleased()
		}
	}

	@Test
	fun liveModeSupportsOldAndNewFirmwareAndStopsBothPorts() {
		for (ack in listOf(false, true)) {
			configure(a, -37, ack = ack)
			configure(b, -31)
			stopped = false
			b.commands.clear()
			assertFailsWith<CancellationException> {
				runRadio(SmolRfMode.LIVE) {
					val result = assertNotNull(it.result)
					assertEquals(-31f, result.aToB.rssiDbm)
					assertEquals(-37f, result.bToA.rssiDbm)
					stopped = true
				}
			}
			assertEquals(!ack, b.commands.any { it.startsWith("RF PING ") })
			assertReleased()
		}
	}

	@Test
	fun quickModeChecksBothCounters() {
		configure(a, -37)
		configure(b, -31)
		val result = assertNotNull(runRadio(SmolRfMode.QUICK))
		assertEquals(SmolRfDirection(100, 100, -31f), result.aToB)
		assertEquals(SmolRfDirection(100, 100, -37f), result.bToA)
		assertReleased()
	}

	@Test
	fun missingWrongOrMismatchedBoardsAreStoppedBeforeMeasurement() {
		configure(a, -37)
		b.reply = { "" }
		val timeout = assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.SCREENING) }
		assertEquals(SmolRfTestError.FIRMWARE, timeout.reason)
		assertEquals("COM4", timeout.port)
		assertEquals(listOf("info"), b.commands)
		assertReleased()
		configure(b, -31, channel = 40)
		val mismatch = assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.GUIDED) }
		assertEquals(SmolRfTestError.RADIO_SETTINGS, mismatch.reason)
		assertReleased()
		b.info = b.info.copy(usbInfo = SerialUsbInfo(serialNumber = "DIFFERENT"))
		val changed = assertFailsWith<SmolRfFailure> { runRadio(SmolRfMode.GUIDED) }
		assertEquals(SmolRfTestError.DEVICE_MISSING, changed.reason)
		assertTrue((a.commands + b.commands).all { it == "info" || it == "RF STOP" })
		assertReleased()
	}
}
