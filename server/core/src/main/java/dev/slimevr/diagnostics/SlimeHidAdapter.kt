package dev.slimevr.diagnostics

import dev.slimevr.VRServer
import dev.slimevr.diagnostics.hid.HidInput
import dev.slimevr.diagnostics.hid.LegacyHidReport
import dev.slimevr.diagnostics.hid.WirelessPoseMonitor
import dev.slimevr.diagnostics.logging.DeepRecording
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.hid.HIDCommon
import dev.slimevr.tracking.trackers.hid.HIDDevice
import dev.slimevr.tracking.trackers.udp.BoardType
import dev.slimevr.tracking.trackers.udp.IMUType
import dev.slimevr.tracking.trackers.udp.MCUType
import dev.slimevr.tracking.trackers.udp.MagnetometerStatus
import io.eiren.util.logging.LogManager
import java.util.function.Consumer

/** Host-specific device creation, tracker updates and logging. No packet offsets or slot routing here. */
object SlimeHidAdapter {
	fun attach(
		devices: MutableList<HIDDevice>,
		serial: String?,
		vendor: Int,
		product: Int,
		trackers: Consumer<Tracker>,
		added: (HIDDevice) -> Unit = { VRServer.instance.deviceManager.addDevice(it) },
	) = HidInput(
		devices, serial, HIDCommon.matchesReceiver(vendor, product), ::create, added,
		{ device, report -> consume(device, report, trackers) },
		{ bytes -> DeepRecording.active?.hid(serial, vendor, product, bytes) },
	)

	internal fun create(slot: Int, serial: String?, address: String, receiver: Boolean?) =
		HIDDevice(slot, serial).apply {
			name = address
			manufacturer = "HID Device"
			hardwareIdentifier = address
			viaReceiver = receiver
			LogManager.info("[TrackerServer] Added device $address for ${serial ?: "Unknown HID Device"}, id $slot")
		}

	internal fun consume(device: HIDDevice, report: LegacyHidReport, trackers: Consumer<Tracker>) {
		if (!device.slotActive) return
		if (report.fromReceiver) WirelessPoseMonitor.onReport(device)
		val trackerId = HIDCommon.PRIMARY_TRACKER_NUM
		if (report.type == 0) {
			val imu = IMUType.getById(report.imu.toUInt())
			val mag = MagnetometerStatus.getById(report.magnetometer.toUByte())
			if (imu != null && mag != null) {
				HIDCommon.setUpSensor(device, trackerId, imu, TrackerStatus.OK, mag, trackers)
			}
		}
		val tracker = device.getTracker(trackerId) ?: return
		if (tracker.status == TrackerStatus.TIMED_OUT || tracker.status == TrackerStatus.DISCONNECTED) {
			tracker.setSleepTime(Long.MAX_VALUE)
			tracker.status = TrackerStatus.OK
		}

		if (report.runtime >= 0) tracker.batteryRemainingRuntime = report.runtime
		when (val timeout = report.timeout) {
			0 -> Unit
			65535 -> tracker.setSleepTime(Long.MAX_VALUE)
			else -> tracker.setSleepTime(System.currentTimeMillis() + timeout)
		}
		if (report.battery >= 0) {
			tracker.batteryLevel = if (report.battery == 128) -1f else (report.battery and 127).toFloat()
			tracker.batteryVoltage = (report.voltage + 245f) / 100f
			tracker.temperature = if (report.temperature > 0) report.temperature / 2f - 39f else null
		}
		if (report.type == 0) {
			BoardType.getById(report.board.toUInt())?.let { device.boardType = it }
			MCUType.getById(report.mcu.toUInt())?.let { device.mcuType = it }
			val date = report.firmwareDate
			device.firmwareDate = String.format("%04d-%02d-%02d", 2020 + (date shr 9 and 127), date shr 5 and 15, date and 31)
			device.firmwareVersion = report.firmwareVersion
		}
		if (report.button >= 0) {
			val previous = tracker.button ?: 0
			val button = report.button
			if ((button and 3) != (previous and 3)) tracker.diagnosticHealth?.button(button)
			if (button and previous.inv() and 3 != 0) VRServer.instance.tapSetupHandler.sendTap(tracker)
			tracker.button = button
		}
		if (report.rssi >= 0) tracker.signalStrength = -report.rssi
		if (report.type == 3) {
			TrackerStatus.getById(report.status)?.let { tracker.status = it }
			tracker.packetsReceived = report.received
			tracker.packetsLost = report.lost
			tracker.packetLoss = report.packetLoss
		}

		val magnetic = report.type == 4
		val rotation = report.rotation
		val vector = report.vector
		if (report.hasMotion) {
			tracker.setRotation(rotation)
			if (magnetic) tracker.setMagVector(vector) else tracker.setAcceleration(vector)
		}
		tracker.diagnosticHealth?.report(
			report.validPose, rotation, report.hasMotion, vector, magnetic,
			report.rssi.coerceAtLeast(0), report.windowsHit, report.windowsMissed,
		)
		if (!report.hasMotion) {
			tracker.heartbeat()
			return
		}
		if (report.validPose) {
			DeepRecording.active?.frame(
				tracker, if (magnetic) "pose_mag" else "pose_accel", report.type,
				floatArrayOf(rotation.w, rotation.x, rotation.y, rotation.z, vector.x, vector.y, vector.z),
			)
		}
		tracker.dataTick()
		if (report.fromReceiver && report.validPose) WirelessPoseMonitor.onPose(device)
	}
}
