package dev.slimevr.diagnostics.logging

import com.fasterxml.jackson.databind.ObjectMapper
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.time.Instant
import java.time.ZoneOffset
import java.util.concurrent.atomic.AtomicBoolean
import java.util.logging.Level
import java.util.logging.Logger

private val logger = Logger.getLogger("dev.slimevr.diagnostics.logging")

internal fun logWarning(message: String, failure: Throwable? = null) {
	logger.log(Level.WARNING, message, failure)
}

/** Low-frequency events only. Never pass raw serial traffic, credentials or device names. */
object TestDebugLog {
	@Volatile
	var logDirectory: Path? = null
		private set

	/** The host supplies its resolved log root at startup. Never fall back to the working directory. */
	@Synchronized
	fun initialize(directory: Path) {
		check(!activeSession)
		logDirectory = directory
		samples = null
		failedBatches = 0
		warned.set(false)
	}

	private val mapper = ObjectMapper()
	private var samples: TrackerSampleLog? = null
	private val warned = AtomicBoolean()
	private var failedBatches = 0L
	private var activeSession = false

	@Synchronized
	fun serverStarted() {
		val root = logDirectory ?: return
		try {
			val marker = Files.createDirectories(root.resolve("test-debug")).resolve("server.running")
			if (Files.exists(marker)) record("server.unclean_exit", "reason" to "missing_shutdown")
			Files.writeString(marker, Instant.now().toString())
			activeSession = true
			record("server.started")
		} catch (failure: Exception) {
			logWarning("[Test debug] Cannot start session log", failure)
		}
	}

	@Synchronized
	fun serverStopped(reason: String) {
		if (!activeSession) return
		activeSession = false
		record("server.stopped", "reason" to reason)
		try {
			logDirectory?.resolve("test-debug/server.running")?.let { Files.deleteIfExists(it) }
		} catch (failure: Exception) {
			logWarning("[Test debug] Cannot close session log", failure)
		}
	}
	private val portPattern = Regex("COM[1-9][0-9]{0,5}", RegexOption.IGNORE_CASE)
	private val serialPattern = Regex("[A-Fa-f0-9]{12,16}")

	/** Log only known operation names, never arguments or Wi-Fi credentials. */
	fun serialSent(port: String?, serialText: String) {
		val command = when (val action = serialText.trim().lowercase()) {
			"reboot", "meow", "dfu", "info", "list", "uptime", "pair", "exit", "calibrate", "six_side_calibrate" -> action
			else -> "custom"
		}
		record("serial.sent", "port" to port, "command" to command)
	}

	fun record(event: String, vararg fields: Pair<String, Any?>) {
		val row = linkedMapOf<String, Any>()
		for ((key, value) in fields) {
			if (value == null) continue
			if (key.startsWith("port") && !portPattern.matches(value.toString())) continue
			if (key.startsWith("serial") && !serialPattern.matches(value.toString())) continue
			row[key] = value
		}
		append(Instant.now(), event, listOf(row))
	}

	/** One write per sampling interval. Samples have their own file and export budget. */
	@Synchronized
	internal fun append(now: Instant, event: String, rows: List<Map<String, Any>>) {
		if (rows.isEmpty()) return
		val root = logDirectory ?: return
		try {
			val date = now.atZone(ZoneOffset.UTC).toLocalDate()
			val directory = Files.createDirectories(root.resolve("test-debug"))
			if (failedBatches > 0) {
				val missed = mapOf("time" to now.toString(), "event" to "monitor.missed", "reason" to "write_failed", "count" to failedBatches)
				Files.writeString(directory.resolve("server-$date.jsonl"), mapper.writeValueAsString(missed) + "\n", StandardOpenOption.CREATE, StandardOpenOption.APPEND)
				failedBatches = 0
			}
			if (event == "tracker.sample") {
				val log = samples ?: TrackerSampleLog(directory, mapper).also { samples = it }
				log.append(now, rows)
				warned.set(false)
				return
			}
			val lines = buildString {
				for (row in rows) {
					val entry = linkedMapOf<String, Any>("time" to now.toString(), "event" to event)
					entry.putAll(row)
					append(mapper.writeValueAsString(entry)).append('\n')
				}
			}
			val stream = if (event.startsWith("pair.")) "pair" else "server"
			Files.writeString(
				directory.resolve("$stream-$date.jsonl"),
				lines,
				StandardOpenOption.CREATE, StandardOpenOption.APPEND,
			)
			warned.set(false)
		} catch (failure: Exception) {
			failedBatches++
			if (event == "tracker.sample") samples = null
			if (!warned.getAndSet(true)) logWarning("[Test debug] Cannot write event log", failure)
		}
	}
}
