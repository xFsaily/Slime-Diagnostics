package dev.slimevr.tracking.trackers.hid

import dev.slimevr.diagnostics.hid.HidBinding
import dev.slimevr.tracking.trackers.Device
import dev.slimevr.tracking.trackers.DeviceOrigin
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.udp.BoardType
import dev.slimevr.tracking.trackers.udp.MCUType
import dev.slimevr.tracking.trackers.udp.MagnetometerStatus

class HIDDevice(hidId: Int, override val sourceSerial: String? = null) : Device(DeviceOrigin.HID), HidBinding {
	@Volatile
	override var hidId: Int = hidId
		internal set
	@Volatile
	override var slotActive: Boolean = true
		internal set

	override val hasTrackers: Boolean get() = trackers.isNotEmpty()

	override fun bindSlot(slot: Int) {
		hidId = slot
		slotActive = true
	}

	override fun releaseSlot() {
		slotActive = false
		for (tracker in trackers.values) tracker.status = TrackerStatus.DISCONNECTED
	}

	override var viaReceiver: Boolean? = null
	override var hardwareIdentifier: String = "Unknown"
	override var boardType: BoardType = BoardType.UNKNOWN
	override var mcuType: MCUType = MCUType.UNKNOWN
	fun getTracker(id: Int): Tracker? = trackers[id]

	override suspend fun setMag(status: MagnetometerStatus, sensorId: Int) {
		val tracker = trackers[sensorId] ?: error("Tracker $sensorId not found in device $this")
		tracker.magStatus = status
	}
}
