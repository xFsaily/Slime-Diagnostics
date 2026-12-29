package dev.slimevr.diagnostics

import dev.slimevr.diagnostics.hid.HidBinding
import dev.slimevr.diagnostics.logging.DeepRecording
import dev.slimevr.tracking.trackers.DeviceOrigin
import dev.slimevr.tracking.trackers.Tracker
import io.github.axisangles.ktmath.Quaternion
import io.github.axisangles.ktmath.Vector3

/** Snapshot identifiers before queuing. The writer must never look up a possibly reassigned HID slot. */
internal fun DeepRecording.Session.frame(tracker: Tracker, type: String, packet: Int?, values: FloatArray) {
	val device = tracker.device
	val hid = device as? HidBinding
	frame(device?.hardwareIdentifier, hid?.sourceSerial, tracker.trackerNum, hid?.hidId, type, packet, values)
}

// HID also decodes padding as a quaternion. Only SlimeHidAdapter counts validated reports there.
// Keep the daily accumulator and optional deep capture independent, including when one is disabled.
internal fun Tracker.observePose(rotation: Quaternion) {
	if (device?.origin != DeviceOrigin.UDP) return
	diagnosticHealth?.pose(rotation)
	DeepRecording.active?.frame(this, "pose_udp", null, floatArrayOf(rotation.w, rotation.x, rotation.y, rotation.z))
}

internal fun Tracker.observeAcceleration(vec: Vector3) {
	if (device?.origin != DeviceOrigin.UDP) return
	diagnosticHealth?.acceleration(vec)
	DeepRecording.active?.frame(this, "accel_udp", null, floatArrayOf(vec.x, vec.y, vec.z))
}

internal fun Tracker.observeMagnetic(vec: Vector3) {
	if (device?.origin != DeviceOrigin.UDP) return
	diagnosticHealth?.magnetic(vec)
	DeepRecording.active?.frame(this, "mag_udp", null, floatArrayOf(vec.x, vec.y, vec.z))
}
