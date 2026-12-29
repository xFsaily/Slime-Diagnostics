package dev.slimevr.diagnostics.logging

import io.github.axisangles.ktmath.Quaternion
import kotlin.math.roundToInt

/** Stable names in the log. Only the host adapter maps its own status codes to them. */
internal enum class SampleStatus(val sendData: Boolean) {
	DISCONNECTED(false), OK(true), BUSY(true), ERROR(false), OCCLUDED(false), TIMED_OUT(false),
}

/** Only collected at the sampling boundary, never for an individual event. */
internal class TrackingProfile(
	val mountFix: Quaternion?,
	val filter: String,
	val filterAmount: Float,
	val driftRequested: Boolean,
	val driftActive: Boolean,
	val driftAllowed: Boolean,
	val driftPrediction: Boolean,
	val driftAmount: Float,
	val maxResets: Int,
	val hideCorrection: Boolean,
	val stayEnabled: Boolean?,
)

// No mutable host object is retained by the asynchronous writer. The window is handed off once.
internal class TrackerReading(
	val id: Long,
	val status: SampleStatus,
	private val trackerNum: Int,
	private val mode: String,
	private val hardwareIdentifier: String,
	private val sourceSerial: String? = null,
	val previous: SampleStatus? = null,
	val window: TrackerHealth.Window? = null,
	private val profile: TrackingProfile? = null,
	private val trackerPosition: String? = null,
	private val mounting: Quaternion? = null,
	private val imuType: String? = null,
	private val magStatus: String? = null,
	private val boardType: String? = null,
	private val mcuType: String? = null,
	private val firmwareVersion: String? = null,
	private val firmwareDate: String? = null,
	private val hasCompletedRestCalibration: Boolean? = null,
	private val tps: Float? = null,
	private val signalStrength: Int? = null,
	private val ping: Int? = null,
	private val packetsReceived: Int? = null,
	private val packetsLost: Int? = null,
	private val packetLoss: Float? = null,
	private val batteryLevel: Float? = null,
	private val batteryVoltage: Float? = null,
	private val temperature: Float? = null,
) {
	companion object {
		private val identifier = Regex("(?:[A-F0-9]{12}|[A-F0-9]{16})")
		private val version = Regex("""[vV]?\d[0-9a-zA-Z.+_-]{0,52}""")
		private val buildDate = Regex("""\d{4}-\d{2}-\d{2}""")
	}

	fun format(): MutableMap<String, Any> {
		val hardwareId = hardwareIdentifier.replace(":", "").uppercase()
		return LinkedHashMap<String, Any>(40).apply {
			if (identifier.matches(hardwareId)) put("hardwareId", hardwareId) else put("tracker_id", id)
			sourceSerial?.uppercase()?.takeIf(identifier::matches)?.let { put("serial", it) }
			put("sensor", trackerNum)
			put("mode", mode)
			put("position", trackerPosition ?: "UNASSIGNED")
			mounting?.let { angles("mount", it) }
			// Only the profile writer persists these settings, never the per-second row.
			profile?.run {
				mountFix?.let { angles("mount_fix", it) }
				put("filter_mode", filter)
				if (filterAmount.isFinite()) put("filter_amount", filterAmount)
				put("drift_requested", driftRequested)
				put("drift_active", driftActive)
				put("drift_allowed", driftAllowed)
				put("drift_prediction", driftPrediction)
				if (driftAmount.isFinite()) put("drift_amount", driftAmount)
				put("drift_max_resets", maxResets)
				put("hide_yaw_correction", hideCorrection)
				stayEnabled?.let { put("stay_enabled", it) }
			}
			put("status", status.name)
			previous?.let { put("previous", it.name) }
			imuType?.let { put("imu", it) }
			magStatus?.let { put("mag", it) }
			boardType?.let { put("board", it) }
			mcuType?.let { put("mcu", it) }
			firmwareVersion?.takeIf(version::matches)?.let { put("version", it) }
			firmwareDate?.takeIf(buildDate::matches)?.let { put("firmware_date", it) }
			hasCompletedRestCalibration?.let { put("calibrated", it) }
			// On loss these are the last known values. Do not replay them on reconnect.
			if (previous != null && !previous.sendData) return@apply
			tps?.takeIf { it.isFinite() }?.let { put("tps", it.toInt()) }
			signalStrength?.takeIf { it < 0 }?.let { put("rssi_dbm", it) }
			ping?.let { put("ping_ms", it) }
			packetsReceived?.let { put("received", it) }
			packetsLost?.let { put("lost", it) }
			packetLoss?.takeIf { it in 0f..1f }?.let { put("loss_pct", (it * 10000).roundToInt() / 100.0) }
			// SlimeVR encodes an empty battery as -1 and an unavailable level as 0.
			batteryLevel?.let {
				if (it == -1f) put("battery_pct", 0)
				if (it > 0f && it <= 100f) put("battery_pct", it.toInt())
			}
			batteryVoltage?.takeIf { it.isFinite() && it > 0f }?.let { put("voltage_v", it) }
			temperature?.takeIf { it.isFinite() }?.let { put("temperature_c", it) }
		}
	}
}
