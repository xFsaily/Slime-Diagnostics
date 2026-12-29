package dev.slimevr.diagnostics.logging

import com.fasterxml.jackson.core.JsonGenerator
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.SerializationFeature
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.StandardOpenOption.WRITE
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.zip.Deflater
import java.util.zip.GZIPOutputStream

/** Explicit, process-local capture. The normal diagnostic ZIP never traverses deep-debug. */
class DeepRecording(private val directory: Path) : AutoCloseable {
	companion object {
		@Volatile
		var active: Session? = null
			private set

		private val mapper = ObjectMapper().disable(SerializationFeature.FLUSH_AFTER_WRITE_VALUE)
	}

	private val instance = UUID.randomUUID().toString()
	private val request = directory.resolve("deep-request.json")
	private val state = directory.resolve("deep-state.json")
	private val output = directory.resolve("deep-debug")
	private var session: Session? = null
	private var initialized = false
	private var closed = false
	private var acknowledgement = ""
	private var error = ""
	private var warned = false

	// Called on the background writer even when daily monitoring is off.
	@Synchronized
	fun poll() {
		if (closed) return
		try {
			if (!initialized) {
				Files.createDirectories(directory)
				publish()
				initialized = true
			}
			if (Files.isRegularFile(request, NOFOLLOW_LINKS) && Files.size(request) in 1..512) {
				val command = runCatching { mapper.readTree(Files.readString(request)) }.getOrNull()
				Files.deleteIfExists(request)
				if (command != null && command.path("instance").asText() == instance &&
					System.currentTimeMillis() - command.path("time").asLong() in -1000L..10000L
				) {
					acknowledgement = command.path("id").asText().take(50)
					when (command.path("action").asText()) {
						"start" -> if (session?.running != true) {
							error = ""
							Files.createDirectories(output)
							check(Files.isDirectory(output, NOFOLLOW_LINKS))
							if (lowSpace()) {
								error = "space"
							} else {
								val next = Session(output)
								session = next
								active = next
							}
						}
						"stop" -> stop()
					}
					publish()
				}
			}
			val current = session
			if (current != null && active === current) {
				if (current.failed || lowSpace()) {
					error = if (current.failed) "write" else "space"
					stop()
				}
				publish()
			}
			warned = false
		} catch (e: Exception) {
			stop()
			error = "write"
			runCatching { publish() }
			if (!warned) logWarning("[Deep recording] Unable to record", e)
			warned = true
		}
	}

	private fun lowSpace() = Files.getFileStore(output).usableSpace < 256L * 1024 * 1024

	private fun publish() {
		val current = session
		val status = mapOf(
			"instance" to instance, "ack" to acknowledgement, "time" to System.currentTimeMillis(),
			"running" to (current?.running == true), "closed" to closed, "error" to error,
			"file" to current?.file?.fileName?.toString(), "started" to current?.started, "seconds" to current?.seconds,
			"reports" to current?.reports, "frames" to current?.frames, "dropped" to current?.dropped?.get(),
			"bytes" to (current?.file?.takeIf { Files.isRegularFile(it, NOFOLLOW_LINKS) }?.let { Files.size(it) } ?: 0),
		)
		val tmp = Files.createTempFile(directory, "deep-state-", ".tmp")
		try {
			Files.writeString(tmp, mapper.writeValueAsString(status))
			Files.move(tmp, state, ATOMIC_MOVE, REPLACE_EXISTING)
		} finally {
			Files.deleteIfExists(tmp)
		}
	}

	private fun stop() {
		if (active === session) active = null
		session?.close()
		if (session?.failed == true) error = "write"
	}

	@Synchronized
	override fun close() {
		if (closed) return
		closed = true
		stop()
		if (initialized) runCatching { publish() }
	}

	class Session internal constructor(directory: Path) : AutoCloseable {
		val started = System.currentTimeMillis()
		private val origin = System.nanoTime()
		@Volatile private var endedUs: Long? = null
		val seconds get() = (endedUs ?: elapsed()) / 1_000_000L
		val file: Path = directory.resolve("deep-${started}-${UUID.randomUUID()}.jsonl.gz")
		private val queue = ArrayBlockingQueue<Any>(8192)
		val dropped = AtomicLong()
		@Volatile var reports = 0L
			private set
		@Volatile var frames = 0L
			private set
		@Volatile var failed = false
			private set
		@Volatile var running = true
			private set
		private val worker = Thread({
			try {
				Files.newOutputStream(file, WRITE, NOFOLLOW_LINKS).use { raw ->
					val gzip = object : GZIPOutputStream(raw.buffered(65536), 65536, true) {
						init { def.setLevel(Deflater.BEST_SPEED) }
					}
					gzip.use { mapper.factory.createGenerator(it).use(::drain) }
				}
			} catch (e: Exception) {
				failed = true
				running = false
				logWarning("[Deep recording] Capture failed", e)
			} finally {
				endedUs = elapsed()
			}
		}, "SlimeVR deep capture").apply { isDaemon = true }

		private class Hid(val us: Long, val serial: String?, val vid: Int, val pid: Int, val hid: ByteArray)
		private class Frame(val us: Long, val hardwareId: String?, val serial: String?, val sensor: Int, val slot: Int?,
			val type: String, val packet: Int?, val values: FloatArray)

		init {
			// Create the file before reporting success to the UI.
			Files.createFile(file)
			worker.start()
		}

		fun hid(serial: String?, vendor: Int, product: Int, data: ByteArray) =
			offer(Hid(elapsed(), serial, vendor, product, data.copyOf()))

		// The caller transfers ownership of the frame values. No reference to a host device is queued.
		fun frame(
			hardwareId: String?, serial: String?, sensor: Int, slot: Int?,
			type: String, packet: Int?, values: FloatArray,
		) = offer(Frame(elapsed(), hardwareId, serial, sensor, slot, type, packet, values))

		private fun elapsed() = (System.nanoTime() - origin) / 1000

		@Synchronized
		private fun offer(value: Any) {
			if (running && !queue.offer(value)) dropped.incrementAndGet()
		}

		private fun drain(json: JsonGenerator) {
			json.setRootValueSeparator(null)
			fun line(value: Any) {
				mapper.writeValue(json, value)
				json.writeRaw('\n')
			}
			line(mapOf("version" to 1, "utc" to Instant.ofEpochMilli(started).toString(), "timeUnit" to "us",
				"hid" to "base64", "quaternion" to "wxyz", "accel" to "m/s2", "mag" to "mG"))
			var flushAt = System.nanoTime()
			while (running || queue.isNotEmpty()) {
				val row = queue.poll(100, TimeUnit.MILLISECONDS)
				if (row != null) {
					line(row)
					if (row is Hid) reports++ else if (row is Frame && row.type.startsWith("pose")) frames++
				}
				if (System.nanoTime() >= flushAt) {
					json.flush()
					flushAt = System.nanoTime() + 1_000_000_000L
				}
			}
			line(mapOf("end_us" to elapsed(), "reports" to reports, "frames" to frames, "dropped" to dropped.get()))
		}

		override fun close() {
			synchronized(this) { running = false }
			worker.join(3000)
			if (worker.isAlive) failed = true
		}
	}
}
