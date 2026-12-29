package dev.slimevr.tracking.trackers.hid

import dev.slimevr.VRServer
import dev.slimevr.diagnostics.SlimeHidAdapter
import dev.slimevr.diagnostics.hid.HidSlots
import dev.slimevr.diagnostics.hid.LegacyHidReport
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.udp.IMUType
import dev.slimevr.tracking.trackers.udp.MagnetometerStatus
import io.eiren.util.logging.LogManager
import kotlinx.coroutines.runBlocking
import java.util.function.Consumer

/**
 * A collection of shared HID functions between OS specific HID implementations.
 */
class HIDCommon {
	companion object {
		const val HID_TRACKER_RECEIVER_VID = 0x1209
		const val HID_RECEIVER_PID = 0x7690
		const val HID_TRACKER_PID = 0x7692
		const val PRIMARY_TRACKER_NUM = 0

		fun trackerConfigKey(deviceName: String?, trackerNum: Int = PRIMARY_TRACKER_NUM) = "$deviceName/$trackerNum"
		const val GESTURES_INC_VID = 0x4E76
		const val GESTURES_INC_PID_D2DX = 0xD2D0
		const val GESTURES_INC_PID_D2DX_MASK = 0xFFF0

		const val PACKET_SIZE = LegacyHidReport.SIZE

		data class HidProductRule(
			val vendorId: Int,
			val productId: Int,
			val productMask: Int = 0xFFFF,
		)

		val receiverProductRules = listOf(
			HidProductRule(HID_TRACKER_RECEIVER_VID, HID_RECEIVER_PID),
			HidProductRule(GESTURES_INC_VID, GESTURES_INC_PID_D2DX, GESTURES_INC_PID_D2DX_MASK),
		)
		val trackerProductRules = listOf(
			HidProductRule(HID_TRACKER_RECEIVER_VID, HID_TRACKER_PID),
		)

		private fun matchesProductRule(vendorId: Int, productId: Int, rule: HidProductRule): Boolean = vendorId == rule.vendorId && (productId and rule.productMask) == rule.productId

		fun allProductRules(): List<HidProductRule> = (receiverProductRules + trackerProductRules)

		fun matchesReceiver(vendorId: Int, productId: Int): Boolean = receiverProductRules.any { matchesProductRule(vendorId, productId, it) }

		fun matchesTracker(vendorId: Int, productId: Int): Boolean = trackerProductRules.any { matchesProductRule(vendorId, productId, it) }

		fun matchesAny(vendorId: Int, productId: Int): Boolean = allProductRules().any { matchesProductRule(vendorId, productId, it) }

		// Keep the shared host entry points used by Android and callers that already split reports.
		@JvmOverloads
		fun deviceIdLookup(
			hidDevices: MutableList<HIDDevice>,
			hidSerialNumber: String?,
			deviceId: Int,
			deviceName: String? = null,
			deviceList: MutableList<Int>,
			onAdded: (HIDDevice) -> Unit = { VRServer.instance.deviceManager.addDevice(it) },
		): HIDDevice? = if (deviceName == null) {
			HidSlots.find(hidDevices, deviceList, deviceId)
		} else {
			HidSlots.register(hidDevices, deviceList, hidSerialNumber, null, deviceId, deviceName, SlimeHidAdapter::create, onAdded)
		}

		fun invalidateConflictingSlots(devices: List<HIDDevice>, slots: MutableList<Int>, slot: Int, address: String) =
			HidSlots.invalidate(devices, slots, slot, address)

		fun disconnectSource(devices: List<HIDDevice>, slots: MutableList<Int>) = HidSlots.disconnect(devices, slots)

		internal fun setUpSensor(
			device: HIDDevice,
			trackerId: Int,
			sensorType: IMUType,
			sensorStatus: TrackerStatus,
			magStatus: MagnetometerStatus,
			trackersConsumer: Consumer<Tracker>,
		) {
			// LogManager.info("[TrackerServer] Sensor $trackerId for ${device.name}, status $sensorStatus")
			var imuTracker = device.getTracker(trackerId)
			if (imuTracker == null) {
				var formattedHWID = device.hardwareIdentifier.replace(":", "").takeLast(5)
				imuTracker = Tracker(
					device,
					VRServer.getNextLocalTrackerId(),
					trackerConfigKey(device.name, trackerId),
					"Tracker $formattedHWID",
					null,
					trackerNum = trackerId,
					hasRotation = true,
					hasAcceleration = true,
					userEditable = true,
					imuType = sensorType,
					allowFiltering = true,
					allowReset = true,
					allowMounting = true,
					usesTimeout = false,
					magStatus = magStatus,
					usesSleep = true,
				)
				// usesTimeout false because HID trackers aren't "Disconnected" unless receiver is physically removed probably
				// TODO: Could tracker maybe use "Timed out" status without marking as disconnecting?
				// TODO: can be marked as "Disconnected" by timeout if the tracker has enabled activity timeouts
				device.trackers[trackerId] = imuTracker
				trackersConsumer.accept(imuTracker)
				imuTracker.status = sensorStatus
				LogManager
					.info(
						"[TrackerServer] Added sensor $trackerId for ${device.name}, type $sensorType",
					)
			} else {
				val previousType = imuTracker.imuType
				if (previousType != sensorType) {
					imuTracker.imuType = sensorType
					LogManager.info("[TrackerServer] Updated sensor $trackerId for ${device.name}, type $previousType -> $sensorType")
				}
				runBlocking {
					device.setMag(magStatus, trackerId)
				}
			}
		}

		private val decoder = ThreadLocal.withInitial { LegacyHidReport() }

		fun processPacket(
			dataReceived: ByteArray,
			i: Int,
			packetType: Int,
			device: HIDDevice,
			q: IntArray,
			a: IntArray,
			m: IntArray,
			trackersConsumer: Consumer<Tracker>,
			fromReceiver: Boolean = false,
		) {
			if (!device.slotActive) return
			val report = decoder.get()
			if (report.decode(dataReceived, i, packetType, fromReceiver, q, a, m)) {
				SlimeHidAdapter.consume(device, report, trackersConsumer)
			}
		}
	}
}
