package dev.slimevr.diagnostics.serial

import com.fasterxml.jackson.databind.ObjectMapper
import dev.slimevr.diagnostics.logging.TestDebugLog
import io.eiren.util.logging.LogManager
import java.io.BufferedWriter
import java.io.Closeable
import java.io.IOException
import java.nio.file.Files
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

class SmolRfDebugLog(private val requestId: Long) : Closeable {
	private val started = System.nanoTime()
	val reportedSerials = mutableMapOf<String, String>()
	private var writer: BufferedWriter? = openWriter()

	private fun openWriter(): BufferedWriter? {
		val logDirectory = TestDebugLog.logDirectory
		if (logDirectory == null) {
			LogManager.warning("[Dual-board RF] Log directory unavailable for request $requestId")
			return null
		}
		return try {
			val directory = Files.createDirectories(logDirectory.resolve("rf-tests"))
			val file = Files.createTempFile(directory, "rf-test-${fileTime.format(Instant.now())}-$requestId-", ".jsonl")
			Files.newBufferedWriter(file).also { LogManager.info("[Dual-board RF] Test log: $file") }
		} catch (failure: IOException) {
			LogManager.warning("[Dual-board RF] Could not create test log for request $requestId", failure)
			null
		}
	}

	fun record(event: String, vararg fields: Pair<String, Any?>) {
		val entry = linkedMapOf<String, Any?>(
			"time" to Instant.now().toString(),
			"elapsed_ms" to TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started),
			"request_id" to requestId,
			"event" to event,
		)
		entry.putAll(fields)
		if (event == "test_requested" || event == "test_finished") {
			val a = entry["board_a"] as? Map<*, *>
			val b = entry["board_b"] as? Map<*, *>
			TestDebugLog.record(
				"rf.$event", "request_id" to requestId, "mode" to entry["mode"], "stage" to entry["stage"],
				"error" to entry["error"], "port" to (entry["error_port"] ?: a?.get("port")), "port_b" to b?.get("port"),
				"elapsed_ms" to entry["elapsed_ms"], "serial_a" to (entry["serial_a"] ?: a?.get("serial")),
				"serial_b" to (entry["serial_b"] ?: b?.get("serial")),
			)
		}
		val line = mapper.writeValueAsString(entry)
		val output = writer
		if (output != null) {
			try {
				output.write(line)
				output.newLine()
				output.flush()
				return
			} catch (failure: IOException) {
				LogManager.warning("[Dual-board RF] Switching request $requestId to the server log", failure)
				close()
			}
		}
		LogManager.info("[Dual-board RF] $line")
	}

	override fun close() {
		val output = writer ?: return
		writer = null
		try {
			output.close()
		} catch (failure: IOException) {
			LogManager.warning("[Dual-board RF] Could not close test log for request $requestId", failure)
		}
	}

	companion object {
		private val mapper = ObjectMapper()
		private val fileTime = DateTimeFormatter.ofPattern("uuuu-MM-dd_HH-mm-ss.SSS'Z'").withZone(ZoneOffset.UTC)

		fun direction(value: SmolRfDirection?) = value?.let {
			val lost = it.sent - it.received
			mapOf(
				"sent" to it.sent,
				"received" to it.received,
				"lost" to lost,
				"loss_pct" to it.sent.takeIf { sent -> sent > 0 }?.let { sent -> lost * 100.0 / sent },
				"rssi_dbm" to it.rssiDbm,
			)
		}
	}
}
