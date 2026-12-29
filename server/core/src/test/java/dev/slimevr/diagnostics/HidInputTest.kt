package dev.slimevr.diagnostics

import dev.slimevr.config.TrackerConfig
import dev.slimevr.diagnostics.hid.WirelessPoseMonitor
import dev.slimevr.diagnostics.hid.sourceInfo
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.hid.HIDDevice
import dev.slimevr.tracking.trackers.udp.IMUType
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.test.*

class HidInputTest {
	private val devices = mutableListOf<HIDDevice>()
	private val added = mutableListOf<HIDDevice>()
	private val address = "00AB12345678"
	private val replacement = "112233445566"

	private fun attach(serial: String? = "RX", wireless: Boolean = true) = SlimeHidAdapter.attach(
		devices, serial, 0x1209, if (wireless) 0x7690 else 0x7692,
		{ it.readConfig(TrackerConfig(it)) },
		{ added.add(it) },
	)

	private fun packet(type: Int, slot: Int = 0) = ByteArray(16).apply {
		this[0] = type.toByte()
		this[1] = slot.toByte()
	}

	private fun registration(id: String = address, slot: Int = 0) = packet(255, slot).apply {
		ByteBuffer.wrap(this).order(ByteOrder.LITTLE_ENDIAN).putLong(2, id.toLong(16))
	}

	private fun info(slot: Int = 0, imu: Int = 16) = packet(0, slot).apply {
		this[2] = 75
		this[3] = 140.toByte()
		this[4] = 120
		this[5] = 24
		this[6] = 9
		this[8] = imu.toByte()
		this[10] = 0x83.toByte()
		this[11] = 13
		this[13] = 7
		this[14] = 2
		this[15] = 42
	}

	private fun pose(slot: Int = 0) = packet(1, slot).apply { this[9] = 127 }

	@Test
	fun fullReadUpdatesFirmwareSensorAndStatusWithoutDuplicatingTrackers() {
		val input = attach()
		val status = packet(3, 255).apply {
			this[2] = 1
			this[4] = 200.toByte()
			this[5] = 50
			this[15] = 71
		}
		assertTrue(input.receive(registration(slot = 255) + info(255) + status + packet(0)))
		val device = added.single()
		assertEquals(address, device.hardwareIdentifier)
		assertEquals(255, device.hidId)
		assertEquals("2026-12-03", device.firmwareDate)
		assertEquals("0.7.2", device.firmwareVersion)
		assertTrue(device.published)
		val tracker = assertNotNull(device.getTracker(0))
		assertEquals(IMUType.ICM45686, tracker.imuType)
		assertEquals(75f, tracker.batteryLevel)
		assertEquals(3.85f, tracker.batteryVoltage)
		assertEquals(21f, tracker.temperature)
		assertEquals(-71, tracker.signalStrength)
		assertEquals(0.2f, tracker.packetLoss)
		input.receive(info(255, 13))
		assertEquals(IMUType.LSM6DSV, tracker.imuType)
		assertSame(tracker, added.single().getTracker(0))
	}

	@Test
	fun malformedOrUnregisteredFramesCannotChangeTheLiveSlot() {
		val input = attach()
		assertFalse(input.receive(byteArrayOf()))
		assertFalse(input.receive(registration() + byteArrayOf(1)))
		assertTrue(input.receive(info() + pose() + packet(248) + packet(0)))
		assertTrue(devices.isEmpty())
		input.receive(registration())
		val device = devices.single()
		assertFalse(device.published)
		assertNull(device.sourceInfo(513))
		input.receive(info())
		assertTrue(device.published)
		assertEquals(513L, device.sourceInfo(513)?.id)
		input.receive(registration("000000000000"))
		assertFalse(input.receive(registration(replacement) + info() + ByteArray(3)))
		assertSame(device, devices.single())
		assertTrue(device.published)
	}

	@Test
	fun verifiedSlotInvalidatesBothConflictsAndRequiresAFreshWirelessPose() = runBlocking {
		val input = attach()
		val other = attach("RX-B")
		input.receive(registration() + info() + registration(replacement, 2) + info(2))
		other.receive(registration() + info())
		val original = devices[0]
		val moved = devices[1]
		val peer = devices[2]
		original.getTracker(0)!!.customName = "Ankle"
		input.verifiedSlot("rx", 0, replacement)
		other.verifiedSlot("rx", 0, replacement)
		assertFalse(original.published || moved.published)
		assertNull(original.sourceInfo(513))
		assertTrue(peer.published)
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("RX", replacement, 0, 1500)
		}
		input.receive(pose() + pose(2))
		assertFalse(check.isCompleted)
		input.receive(registration(replacement) + packet(0) + packet(248))
		assertFalse(check.isCompleted)
		assertEquals(TrackerStatus.DISCONNECTED, moved.getTracker(0)!!.status)
		input.receive(pose())
		val result = check.await()
		assertTrue(result.connected)
		assertEquals(1, result.trackerReports)
		assertNull(moved.getTracker(0)!!.customName)
		assertEquals(TrackerStatus.OK, moved.getTracker(0)!!.status)
		assertEquals(0, moved.hidId)
		assertEquals(3, added.size)
	}

	@Test
	fun oldReaderCannotFeedOrInvalidateAReattachedDevice() {
		val first = attach()
		first.receive(registration() + info())
		val device = devices.single()
		first.close()
		val current = attach("rx")
		current.receive(registration(slot = 5))
		assertSame(device, devices.single())
		assertFalse(first.receive(registration(replacement, 5) + info(5) + pose(5)))
		first.verifiedSlot("RX", 5, replacement)
		first.close()
		assertEquals(TrackerStatus.DISCONNECTED, device.getTracker(0)!!.status)
		current.receive(pose(5))
		assertEquals(TrackerStatus.OK, device.getTracker(0)!!.status)
		assertEquals(5, device.hidId)
		assertTrue(device.slotActive)
	}

	@Test
	fun directUsbAndOtherReceiversCannotValidateTheSelectedWirelessLink() = runBlocking {
		val usb = attach("RX", wireless = false)
		val other = attach("RX-B")
		val input = attach()
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("RX", address, 0, 120)
		}
		usb.receive(registration() + info() + pose())
		other.receive(registration() + info() + pose())
		input.receive(registration() + info() + packet(7) + packet(0))
		val result = check.await()
		assertFalse(result.connected)
		assertTrue(result.otherReceiverPose)
		assertEquals(2, result.trackerReports)
		assertEquals(listOf("usb", "wireless", "wireless"), devices.map { it.connectionMode })
		usb.verifiedSlot("RX", 0, replacement)
		assertTrue(devices.first().slotActive)
	}

	@Test
	fun serialReuseAcrossTransportAndAnonymousSourcesNeverCopiesUserSettings() {
		val usb = attach("SHARED", wireless = false)
		usb.receive(registration() + info())
		devices.single().getTracker(0)!!.customName = "USB"
		usb.close()
		attach("SHARED").receive(registration() + info())
		attach(null).use { it.receive(registration() + info()) }
		attach(null).receive(registration() + info())
		assertEquals(4, devices.size)
		assertEquals(listOf("USB", null, null, null), devices.map { it.getTracker(0)!!.customName })
		assertEquals(2, devices.count { it.published })
	}
}
