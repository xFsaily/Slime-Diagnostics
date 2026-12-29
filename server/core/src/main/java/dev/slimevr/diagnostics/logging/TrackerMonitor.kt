package dev.slimevr.diagnostics.logging

import java.nio.file.Path
import java.time.Instant
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/** Capture values on the server thread. Disk I/O must never stall tracking or HID input. */
internal class TrackerMonitor(
	private val write: (Instant, String, List<Map<String, Any>>) -> Unit,
	private val collect: (Long) -> List<TrackerReading>,
	private val detach: () -> Unit,
) : AutoCloseable {
	private val closed = AtomicBoolean()

	@Volatile
	internal var enabled = true
		private set
	val accepting get() = enabled && !closed.get()
	private var detached = false
	private var deep: DeepRecording? = null
	internal fun configure(directory: Path) {
		retention = TrackerLogRetention(directory).also { enabled = it.enabled(true) }
		deep = DeepRecording(directory)
	}

	private val interval = TimeUnit.SECONDS.toNanos(1)
	private var nextSample = System.nanoTime() + interval
	private var retention: TrackerLogRetention? = null
	private var nextRetentionCheck = nextSample
	private val warned = AtomicBoolean()
	private val dropped = AtomicLong()
	private val placements = mutableMapOf<Long, Map<String, Any>>()
	private val recentLoss = mutableMapOf<String, MutableMap<Long, Long>>()
	private val writer = ThreadPoolExecutor(
		1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(128),
		{ task -> Thread(task, "Tracker diagnostic log").apply { isDaemon = true } },
		{ _, pool ->
			if (!pool.isShutdown) dropped.incrementAndGet()
			if (!pool.isShutdown && warned.compareAndSet(false, true)) {
				logWarning("[Test debug] Tracker log queue full, dropping samples")
			}
		},
	)

	internal fun tick(now: Long) {
		if (closed.get() || now - nextSample < 0) return
		val missed = (now - nextSample) / interval
		nextSample = now + interval - (now - nextSample) % interval
		val expire = now - nextRetentionCheck >= 0
		if (expire) nextRetentionCheck = now + 15 * interval
		if (!enabled) {
			if (!detached) {
				detach()
				detached = true
			}
			writer.execute { updatePolicy(expire) }
			return
		}
		detached = false
		val rows = collect(now)
		val time = Instant.ofEpochMilli(System.currentTimeMillis())
		writer.execute {
			updatePolicy(expire)
			if (!enabled) return@execute
			if (missed > 0) write(time, "monitor.missed", listOf(mapOf("count" to missed, "reason" to "late_tick")))
			reportDropped(time)
			if (rows.isNotEmpty()) writeSamples(time, rows)
		}
	}

	private fun updatePolicy(expire: Boolean) {
		deep?.poll()
		val policy = retention ?: return
		val next = policy.enabled(enabled)
		if (enabled != next) {
			enabled = next
			placements.clear()
			recentLoss.clear()
			dropped.set(0)
		}
		if (expire) policy.applyIfChanged()
	}

	private fun writeSamples(time: Instant, samples: List<TrackerReading>) {
		val rows = samples.map { sample ->
			val row = sample.format()
			val placement = row.filterKeys { it == "position" || it.startsWith("mount_") }
			val old = placements.put(sample.id, placement)
			if (old != null && old != placement) write(time, "tracker.placement", listOf(row.toMap()))
			sample.window?.format(row) { event, details -> write(time, event, listOf(row + details)) }
			row
		}
		// Record each receiver once per interval, alongside its first sensor.
		rows.filter { it["mode"] == "wireless" && it["serial"] != null }
			.groupBy { it["serial"] }.values.forEach { group ->
				val first = group.first()
				first["rx_trackers"] = group.size
				first["rx_reports"] = group.sumOf { it["hid_reports"] as? Int ?: 0 }
				first["rx_poses"] = group.sumOf { it["pose_count"] as? Int ?: 0 }
			}
		write(time, "tracker.sample", rows)
	}

	private fun reportDropped(time: Instant) {
		val lost = dropped.getAndSet(0)
		if (lost > 0) write(time, "monitor.missed", listOf(mapOf("count" to lost, "reason" to "queue_full")))
		warned.set(false)
	}

	fun enqueue(event: String, reading: TrackerReading, details: Map<String, Any> = emptyMap()) {
		if (!accepting) return
		val time = Instant.ofEpochMilli(System.currentTimeMillis())
		val now = System.nanoTime()
		writer.execute {
			if (!enabled) return@execute
			reportDropped(time)
			val row = reading.format()
			row.putAll(details)
			write(time, event, listOf(row))
			val receiver = row["serial"] as? String ?: return@execute
			if (row["mode"] != "wireless" || reading.previous?.sendData != true ||
				(reading.status != SampleStatus.TIMED_OUT && reading.status != SampleStatus.DISCONNECTED)
			) return@execute
			val group = recentLoss.getOrPut(receiver) { mutableMapOf() }
			group.values.removeIf { now - it > 2 * interval }
			group[reading.id] = now
			if (group.size >= 2) write(time, "receiver.group_loss", listOf(mapOf("serial" to receiver, "count" to group.size)))
		}
	}

	fun stopDeepRecording() {
		deep?.close()
	}

	override fun close() {
		if (!closed.compareAndSet(false, true)) return
		detach()
		writer.shutdown()
		try {
			writer.awaitTermination(2, TimeUnit.SECONDS)
		} finally {
			stopDeepRecording()
		}
	}
}
