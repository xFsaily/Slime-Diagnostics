package dev.slimevr.diagnostics.logging

import io.github.axisangles.ktmath.EulerOrder
import io.github.axisangles.ktmath.Quaternion
import io.github.axisangles.ktmath.Vector3
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Per sensor. HID/UDP threads only update a small window, never write files. */
internal class TrackerHealth(
	private val event: (String, Map<String, Any>) -> Unit,
) {
	// ktmath uses multi-field value classes. A nullable vector here would box
	// every frame, so represent validity separately and box only at handoff.
	private var rotation = Quaternion.IDENTITY
	private var hasPose = false
	private var previousAccel = Vector3.NULL
	private var hasPreviousAccel = false
	private var lastPose = 0L
	private var watchingSince = Long.MIN_VALUE
	private var stalled = false
	private var sleepAt = Long.MAX_VALUE
	private var sleeping = false
	private var nextSleepLog = Long.MIN_VALUE
	private var suppressedSleepHints = 0
	private var window = Window()

	// One lock per HID report. The input thread never builds maps or formats data.
	@Synchronized
	fun report(
		validPose: Boolean = false,
		q: Quaternion = Quaternion.IDENTITY,
		hasVector: Boolean = false,
		vector: Vector3 = Vector3.NULL,
		magnetic: Boolean = false,
		rssi: Int = 0,
		windowsHit: Int = 0,
		windowsMissed: Int = 0,
	) {
		window.reports++
		// Some receivers always send 0/0 here. Keep only the latest meaningful
		// pair in this interval, not a sum over possibly overlapping status packets.
		if (windowsHit != 0 || windowsMissed != 0) {
			window.windowsHit = windowsHit
			window.windowsMissed = windowsMissed
		}
		if (rssi != 0) addSignal(-rssi)
		if (validPose) addPose(q, System.nanoTime())
		if (hasVector) {
			if (magnetic) addMagnetic(vector) else addAcceleration(vector)
		}
	}

	@Synchronized
	fun signal(value: Int) = addSignal(value)

	private fun addSignal(value: Int) {
		if (value < 0) {
			window.minRssi = minOf(window.minRssi, value)
			window.maxRssi = maxOf(window.maxRssi, value)
		}
	}

	@Synchronized
	fun pose(q: Quaternion, now: Long = System.nanoTime()) = addPose(q, now)

	private fun addPose(q: Quaternion, now: Long) {
		val norm = q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z
		if (!norm.isFinite() || norm < 0.000001f) return
		val previous = rotation
		val gap = (now - lastPose).coerceAtLeast(0L)
		if (hasPose) {
			window.maxGap = maxOf(window.maxGap, gap)
			// q and -q represent the same orientation. Compare before filtering/resets.
			val dot = abs(q.w * previous.w + q.x * previous.x + q.y * previous.y + q.z * previous.z)
			val oldNorm = previous.w * previous.w + previous.x * previous.x + previous.y * previous.y + previous.z * previous.z
			val cosine = (dot.toDouble() * dot / (norm.toDouble() * oldNorm)).coerceIn(0.0, 1.0)
			window.minCosSquared = minOf(window.minCosSquared, cosine)
			if (gap <= 50_000_000L && cosine <= 0.50000003) window.jumpCount++
		}
		rotation = q
		hasPose = true
		lastPose = now
		window.poses++
	}

	@Synchronized
	fun acceleration(v: Vector3) = addAcceleration(v)

	private fun addAcceleration(v: Vector3) {
		if (!v.finite()) return
		if (hasPreviousAccel) {
			val prev = previousAccel
			val x = v.x - prev.x
			val y = v.y - prev.y
			val z = v.z - prev.z
			window.maxAccelDelta = maxOf(window.maxAccelDelta, (x * x + y * y + z * z).toDouble())
		}
		window.accel = v
		window.hasAccel = true
		previousAccel = v
		hasPreviousAccel = true
	}

	@Synchronized
	fun magnetic(v: Vector3) = addMagnetic(v)

	private fun addMagnetic(v: Vector3) {
		if (!v.finite()) return
		window.mag = v
		window.hasMag = true
	}

	private fun Vector3.finite() = x.isFinite() && y.isFinite() && z.isFinite()

	fun reset(action: String) = event("tracker.reset", mapOf("action" to action))

	fun calibration(value: Boolean) = event("tracker.calibration", mapOf("calibrated" to value))

	fun button(code: Int) {
		val action = when (code and 3) {
			1 -> "single"
			2 -> "double"
			3 -> "held"
			else -> return
		}
		event("tracker.button", mapOf("action" to action, "button_code" to code))
	}

	@Synchronized
	fun schedule(time: Long, now: Long = System.currentTimeMillis()) {
		if (time == Long.MAX_VALUE) {
			if (!sleeping && sleepAt != Long.MAX_VALUE && now < sleepAt) event("tracker.sleep_cancelled", emptyMap())
			nextSleepLog = Long.MIN_VALUE
			suppressedSleepHints = 0
		} else if (sleepAt == Long.MAX_VALUE || abs(time - sleepAt) > 1000) {
			// Some firmwares continuously reschedule sleep. Limit only the diagnostic,
			// never the deadline used by the timeout/wake state machine.
			if (now >= nextSleepLog) {
				event("tracker.sleep_requested", mapOf(
					"sleep_at_ms" to time, "remaining_ms" to (time - now).coerceAtLeast(0),
					"suppressed" to suppressedSleepHints,
				))
				nextSleepLog = now + 60_000
				suppressedSleepHints = 0
			} else {
				suppressedSleepHints++
			}
		}
		sleepAt = time
	}

	@Synchronized
	fun status(status: SampleStatus, now: Long = System.currentTimeMillis()) {
		if (!status.sendData) {
			if (status == SampleStatus.TIMED_OUT && now >= sleepAt && !sleeping) {
				sleeping = true
				event("tracker.sleep_due", mapOf("sleep_at_ms" to sleepAt))
			}
			watchingSince = Long.MIN_VALUE
			lastPose = 0L
			hasPose = false
			hasPreviousAccel = false
			stalled = false
			window = Window()
		} else if (sleeping) {
			sleeping = false
			nextSleepLog = Long.MIN_VALUE
			suppressedSleepHints = 0
			sleepAt = Long.MAX_VALUE
			event("tracker.wake", emptyMap())
		}
	}

	// Atomically hand off the completed window. All formatting runs after unlocking.
	@Synchronized
	fun take(trackPose: Boolean, now: Long): Window {
		val result = window
		window = Window()
		if (trackPose) {
			result.trackPose = true
			if (watchingSince == Long.MIN_VALUE) watchingSince = now
			result.age = ((now - if (hasPose) lastPose else watchingSince) / 1_000_000).coerceAtLeast(0)
			if (hasPose) result.rotation = rotation
			if (!stalled && result.age >= 2000) {
				stalled = true
				result.stalled = true
			} else if (stalled && result.poses > 0 && result.age < 2000) {
				stalled = false
				result.recovered = true
			}
		}
		return result
	}

	internal class Window {
		var reports = 0
		var windowsHit = 0
		var windowsMissed = 0
		var yawCorrectionDeg = Float.NaN
		var filterDeltaRad = Float.NaN
		var stayLocked: Boolean? = null
		var lockedError = Float.NaN
		var centerError = Float.NaN
		var neighborError = Float.NaN
		var poses = 0
		var maxGap = 0L
		var minCosSquared = 1.0
		var jumpCount = 0
		var maxAccelDelta = -1.0
		var minRssi = 0
		var maxRssi = Int.MIN_VALUE
		var accel = Vector3.NULL
		var hasAccel = false
		var mag = Vector3.NULL
		var hasMag = false
		var rotation: Quaternion? = null
		var age = 0L
		var trackPose = false
		var hid = false
		var stalled = false
		var recovered = false
		var runtime: Long? = null

		fun format(row: MutableMap<String, Any>, event: (String, Map<String, Any>) -> Unit) {
			if (windowsHit != 0 || windowsMissed != 0) {
				row["windows_hit"] = windowsHit
				row["windows_missed"] = windowsMissed
			}
			if (yawCorrectionDeg.isFinite()) row["yaw_correction_deg"] = (yawCorrectionDeg * 10).roundToInt() / 10.0
			if (filterDeltaRad.isFinite()) row["filter_delta_deg"] = (Math.toDegrees(filterDeltaRad.toDouble()) * 10).roundToInt() / 10.0
			if (trackPose) {
				if (rotation != null) row["pose_age_ms"] = age
				row["pose_count"] = poses
				if (maxGap > 0) row["max_gap_ms"] = (maxGap / 100_000.0).roundToInt() / 10.0
				if (stalled) event("tracker.pose_stalled", mapOf("elapsed_ms" to age, "reason" to if (rotation == null) "never_seen" else "stale"))
				if (recovered) event("tracker.pose_recovered", mapOf("pose_count" to poses, "max_gap_ms" to maxGap / 1_000_000L))
				if (poses > 0) {
					stayLocked?.let { row["stay_locked"] = if (it) 1 else 0 }
					if (lockedError.isFinite()) row["locked_error_deg"] = (lockedError * 10).roundToInt() / 10.0
					if (centerError.isFinite()) row["center_error_deg"] = (centerError * 10).roundToInt() / 10.0
					if (neighborError.isFinite()) row["neighbor_error_deg"] = (neighborError * 10).roundToInt() / 10.0
					val degrees = (Math.toDegrees(2 * acos(sqrt(minCosSquared))) * 10).roundToInt() / 10.0
					row["rotation_delta_deg"] = degrees
					if (jumpCount > 0) event("tracker.pose_jump", mapOf("count" to jumpCount, "rotation_delta_deg" to degrees))
					rotation?.let { row.angles("rot", it) }
				}
			}
			if (minRssi < 0) {
				row["rssi_min_dbm"] = minRssi
				row["rssi_max_dbm"] = maxRssi
			}
			if (hid) row["hid_reports"] = reports
			if (hasAccel) {
				row.vector("accel", "ms2", accel, 100)
				if (maxAccelDelta >= 0) row["accel_delta_ms2"] = (sqrt(maxAccelDelta) * 100).roundToInt() / 100.0
			}
			if (hasMag) {
				row.vector("mag", "mg", mag, 1)
				row["mag_mg"] = sqrt(mag.x * mag.x + mag.y * mag.y + mag.z * mag.z).roundToInt()
			}
			runtime?.takeIf { it > 0 }?.let { row["battery_remaining_s"] = it / 1_000_000L }
		}

		private fun MutableMap<String, Any>.vector(prefix: String, unit: String, v: Vector3, scale: Int) {
			fun component(value: Float): Number = if (scale == 1) value.roundToInt() else (value * scale).roundToInt().toDouble() / scale
			put("${prefix}_x_$unit", component(v.x))
			put("${prefix}_y_$unit", component(v.y))
			put("${prefix}_z_$unit", component(v.z))
		}
	}
}

internal fun MutableMap<String, Any>.angles(prefix: String, q: Quaternion) {
	val angles = q.toEulerAngles(EulerOrder.YZX)
	fun degrees(value: Float): Double = (Math.toDegrees(value.toDouble()) * 10).roundToInt() / 10.0
	if (angles.x.isFinite() && angles.y.isFinite() && angles.z.isFinite()) {
		put("${prefix}_x_deg", degrees(angles.x))
		put("${prefix}_y_deg", degrees(angles.y))
		put("${prefix}_z_deg", degrees(angles.z))
	}
}
