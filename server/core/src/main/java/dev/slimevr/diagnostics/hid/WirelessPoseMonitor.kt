package dev.slimevr.diagnostics.hid

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.CopyOnWriteArrayList

data class WirelessObservation(
	val connected: Boolean,
	val trackerReports: Int,
	val peersWithPose: Int,
	val receiverSeen: Boolean,
	val otherReceiverPose: Boolean,
	val slotConflict: Boolean,
)

/** Ephemeral subscriptions. Cached poses, heartbeats and USB tracker reports cannot satisfy a new check. */
object WirelessPoseMonitor {
	private class Check(val serial: String, val address: String, val slot: Int) {
		val received = CompletableDeferred<Unit>()
		val peers = mutableSetOf<String>()
		var reports = 0
		var receiverSeen = false
		var otherReceiverPose = false
		var slotConflict = false

		// Only a new, matching registration can clear an earlier conflict.
		// A cached tracker object and its poses cannot prove the slot changed.
		fun matches(address: String, id: Int, registration: Boolean = false): Boolean {
			val sameAddress = this.address.equals(address, ignoreCase = true)
			if (sameAddress != (id == slot)) {
				slotConflict = true
				reports = 0
			} else if (registration && sameAddress) {
				slotConflict = false
			}
			return !slotConflict && sameAddress && id == slot
		}
	}

	private val checks = CopyOnWriteArrayList<Check>()

	suspend fun awaitPose(serial: String, address: String, slot: Int, timeoutMs: Long = 10_000L): WirelessObservation {
		val check = Check(serial, address, slot)
		checks.add(check)
		try {
			val connected = withTimeoutOrNull(timeoutMs) { check.received.await() } != null
			return synchronized(check) {
				WirelessObservation(
					connected, check.reports, check.peers.size, check.receiverSeen,
					check.otherReceiverPose, check.slotConflict,
				)
			}
		} finally {
			checks.remove(check)
		}
	}

	// Receivers send periodic address announcements even when all trackers are off.
	// These confirm the USB stream, but must never count as wireless tracker traffic.
	fun onRegistration(serial: String?, address: String, slot: Int) {
		if (checks.isEmpty()) return
		for (check in checks) {
			if (!check.serial.equals(serial, ignoreCase = true)) continue
			synchronized(check) {
				check.receiverSeen = true
				if (!check.received.isCompleted) check.matches(address, slot, registration = true)
			}
		}
	}

	internal fun onReport(device: HidBinding, packetType: Int, data: ByteArray, offset: Int) {
		if (LegacyHidReport.isTrackerReport(packetType, data, offset)) onReport(device)
	}

	internal fun onReport(device: HidBinding) {
		if (checks.isEmpty() || !device.slotActive || device.viaReceiver == false) return
		for (check in checks) {
			if (!check.serial.equals(device.sourceSerial, ignoreCase = true)) continue
			synchronized(check) {
				check.receiverSeen = true
				if (!check.received.isCompleted && check.matches(device.hardwareIdentifier, device.hidId)) check.reports++
			}
		}
	}

	internal fun onPose(device: HidBinding, fromReceiver: Boolean, packetType: Int, q: IntArray) {
		if (fromReceiver && LegacyHidReport.hasPoseData(packetType, q)) onPose(device)
	}

	internal fun onPose(device: HidBinding) {
		if (checks.isEmpty() || !device.slotActive || device.viaReceiver == false) return
		val address = device.hardwareIdentifier
		if (device.sourceSerial.isNullOrBlank() || !HidSlots.valid(address)) return
		for (check in checks) {
			synchronized(check) {
				if (check.received.isCompleted) return@synchronized
				if (!check.serial.equals(device.sourceSerial, ignoreCase = true)) {
					if (check.address.equals(address, ignoreCase = true)) check.otherReceiverPose = true
				} else {
					check.receiverSeen = true
					if (check.matches(address, device.hidId)) {
						check.received.complete(Unit)
					} else if (device.hidId != check.slot && !check.address.equals(address, ignoreCase = true)) {
						check.peers.add(address)
					}
				}
			}
		}
	}
}
