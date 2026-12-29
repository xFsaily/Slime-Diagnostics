package dev.slimevr.tracking.trackers.hid

import com.google.flatbuffers.FlatBufferBuilder
import dev.slimevr.config.TrackerConfig
import dev.slimevr.diagnostics.hid.WirelessPoseMonitor
import dev.slimevr.protocol.datafeed.createDevicesData
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerPosition
import dev.slimevr.tracking.trackers.TrackerStatus
import io.github.axisangles.ktmath.Quaternion
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNotSame
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import solarxr_protocol.data_feed.DataFeedUpdate
import solarxr_protocol.data_feed.device_data.DeviceDataMaskT

class HIDSlotRemapTest {
	private val devices = mutableListOf<HIDDevice>()
	private val slots = mutableMapOf<String, MutableList<Int>>()
	private val created = mutableListOf<HIDDevice>()
	private val old = "112233445566"
	private val replacement = "AABBCCDDEEFF"
	private val rx = "Receiver-A"

	private fun list(source: String) = slots.getOrPut(source) { mutableListOf() }

	private fun lookup(slot: Int, name: String? = null, source: String = rx): HIDDevice? =
		HIDCommon.deviceIdLookup(devices, source, slot, name, list(source)) { created.add(it) }

	private fun register(slot: Int, address: String, source: String = rx): HIDDevice {
		val device = checkNotNull(lookup(slot, address, source))
		WirelessPoseMonitor.onRegistration(source, device.hardwareIdentifier, slot)
		return device
	}

	private fun packet(device: HIDDevice, type: Int, wireless: Boolean = true) {
		val data = ByteArray(16)
		data[0] = type.toByte()
		data[1] = device.hidId.toByte()
		if (type == 0) {
			data[5] = 24 // Generic nRF
			data[6] = 9 // nRF52
			data[8] = 16 // ICM45686
		} else if (type == 1) {
			data[9] = 127 // non-empty quaternion
		}
		HIDCommon.processPacket(data, 0, type, device, IntArray(4), IntArray(3), IntArray(3), { tracker ->
			tracker.readConfig(TrackerConfig(tracker))
		}, wireless)
	}

	private fun start(device: HIDDevice): Tracker {
		packet(device, 0)
		return checkNotNull(device.getTracker(0))
	}

	@Test
	fun legacyHidStatusKeepsIndependentUnsignedBytesAfterFirmwareCounterWidening() {
		val device = register(1, old)
		val tracker = start(device)
		fun status(received: Int, lost: Int, wireless: Boolean = true) {
			val data = ByteArray(64)
			val offset = 32
			data[offset] = 3
			data[offset + 1] = 1
			data[offset + 4] = received.toByte()
			data[offset + 5] = lost.toByte()
			data[offset + 6] = 200.toByte()
			data[offset + 7] = 17
			data[offset + 15] = 45
			HIDCommon.processPacket(data, offset, 3, device, IntArray(4), IntArray(3), IntArray(3), {}, wireless)
			assertEquals(received and 255, tracker.packetsReceived)
			assertEquals(lost and 255, tracker.packetsLost)
		}
		status(255, 128)
		assertEquals(128f / 383, tracker.packetLoss)
		status(256, 0)
		assertNull(tracker.packetLoss)
		status(0, 255)
		assertEquals(1f, tracker.packetLoss)
		status(65535, 0, false)
		assertEquals(0f, tracker.packetLoss)
		status(1, 2)
		assertEquals(2f / 3, tracker.packetLoss)
	}

	@Test
	fun newOccupantGetsItsOwnTrackerAndOriginalCanReturn() {
		val first = register(1, old)
		val original = start(first)
		original.customName = "Ankle"
		original.trackerPosition = TrackerPosition.LEFT_FOOT
		original.resetsHandler.mountingOrientation = Quaternion.IDENTITY
		val fresh = register(1, replacement)
		val other = start(fresh)
		assertSame(fresh, lookup(1))
		assertNotSame(first, fresh)
		assertNotSame(original, other)
		assertEquals(TrackerStatus.DISCONNECTED, original.status)
		assertFalse(first.slotActive)
		assertEquals("$replacement/0", other.name)
		assertNull(other.customName)
		assertNull(other.trackerPosition)
		assertNotEquals(Quaternion.IDENTITY, other.resetsHandler.mountingOrientation)
		assertSame(fresh, register(1, replacement.lowercase()))
		assertSame(first, register(1, old))
		assertSame(original, start(first))
		assertEquals("Ankle", original.customName)
		assertEquals(TrackerPosition.LEFT_FOOT, original.trackerPosition)
		assertEquals(Quaternion.IDENTITY, original.resetsHandler.mountingOrientation)
		assertEquals(2, created.size)
	}

	@Test
	fun movingASlotDoesNotDuplicateTheTrackerOrAffectAnotherReceiver() {
		val a = register(0, old)
		val b = register(1, replacement)
		val other = register(0, old, "Receiver-B")
		assertNotSame(a, other)
		assertSame(a, register(1, old))
		assertNull(lookup(0))
		assertEquals(1, a.hidId)
		assertFalse(b.slotActive)
		assertSame(b, register(0, replacement))
		assertSame(a, lookup(1))
		assertSame(other, lookup(0, source = "Receiver-B"))
		assertEquals(0, other.hidId)
		assertEquals(3, created.size)
		assertNull(lookup(1, "000000000000"))
		assertNull(lookup(1, "malformed"))
		assertSame(a, lookup(1))
	}

	@Test
	fun feedContainsOnlyCurrentHardwareIdsInStableOrder() {
		val stale = register(0, old)
		start(stale)
		val peer = register(1, "778899AABBCC")
		start(peer)
		val fresh = register(0, replacement)
		start(fresh)
		register(2, "123456789ABC") // has not sent its tracker information yet
		val builder = FlatBufferBuilder(512)
		val vector = createDevicesData(builder, DeviceDataMaskT().apply { deviceData = true }, devices.toMutableList())
		DataFeedUpdate.startDataFeedUpdate(builder)
		DataFeedUpdate.addDevices(builder, vector)
		builder.finish(DataFeedUpdate.endDataFeedUpdate(builder))
		val update = DataFeedUpdate.getRootAsDataFeedUpdate(builder.dataBuffer())
		assertEquals(2, update.devicesLength())
		assertEquals(peer.hardwareIdentifier, update.devices(0).hardwareInfo().hardwareIdentifier())
		assertEquals(replacement, update.devices(1).hardwareInfo().hardwareIdentifier())
		assertEquals(fresh.id, update.devices(1).id().id())
	}

	@Test
	fun reattachingRequiresRegistrationThenRealReports() {
		val device = register(0, old)
		val tracker = start(device)
		HIDCommon.disconnectSource(devices, list(rx))
		assertNull(lookup(0))
		assertEquals(TrackerStatus.DISCONNECTED, tracker.status)
		assertSame(device, register(0, old))
		assertEquals(TrackerStatus.DISCONNECTED, tracker.status)
		for (type in listOf(0, 248, 251)) {
			HIDCommon.processPacket(ByteArray(16), 0, type, device, IntArray(4), IntArray(3), IntArray(3), { error("padding") }, true)
		}
		assertEquals(TrackerStatus.DISCONNECTED, tracker.status)
		packet(device, 1)
		assertEquals(TrackerStatus.OK, tracker.status)
		assertEquals(1, created.size)
	}

	@Test
	fun verifiedReadbackInvalidatesOnlyConflictsAndCannotConfirmPose() = runBlocking {
		val prior = register(0, old)
		val peer = register(1, "778899AABBCC")
		val previousSlot = register(2, replacement)
		HIDCommon.invalidateConflictingSlots(devices, list(rx), 0, replacement)
		assertFalse(prior.slotActive)
		assertFalse(previousSlot.slotActive)
		assertNull(lookup(0))
		assertNull(lookup(2))
		assertSame(peer, lookup(1))
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose(rx, replacement, 0, 100)
		}
		WirelessPoseMonitor.onPose(previousSlot, true, 1, intArrayOf(0, 0, 0, 100))
		val bound = register(0, replacement)
		start(bound)
		packet(bound, 1, wireless = false)
		val result = check.await()
		assertFalse(result.connected || result.slotConflict)
		assertEquals(1, result.trackerReports)
	}

	@Test
	fun wrongReceiverAndPeerRegistrationsCannotClearAConflict() = runBlocking {
		val current = register(0, replacement)
		start(current)
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose(rx, replacement, 0, 100)
		}
		WirelessPoseMonitor.onRegistration(rx, old, 0)
		WirelessPoseMonitor.onRegistration("Receiver-B", replacement, 0)
		WirelessPoseMonitor.onRegistration(rx, "123456789ABC", 2)
		packet(current, 1)
		val result = check.await()
		assertTrue(result.slotConflict)
		assertFalse(result.connected)
		assertEquals(0, result.trackerReports)
	}

	@Test
	fun sixReusedSlotsRecoverDuringTheSameWirelessCheck() = runBlocking {
		repeat(6) { slot -> register(slot, "11111111111$slot") }
		repeat(6) { slot ->
			val address = "22222222222$slot"
			val check = async(start = CoroutineStart.UNDISPATCHED) {
				WirelessPoseMonitor.awaitPose(rx, address, slot, 1500)
			}
			val stale = register(slot, "11111111111$slot")
			start(stale)
			packet(stale, 1)
			val current = register(slot, address)
			start(current)
			packet(current, 1)
			val result = check.await()
			assertTrue(result.connected)
			assertFalse(result.slotConflict)
			assertEquals(2, result.trackerReports)
			assertSame(current, lookup(slot))
			assertFalse(stale.slotActive)
		}
		assertEquals(6, devices.count { it.slotActive })
		assertEquals(6, list(rx).distinct().size)
	}
}
