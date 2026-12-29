package dev.slimevr.tracking.trackers.hid

import dev.slimevr.diagnostics.hid.WirelessPoseMonitor
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class WirelessPoseMonitorTest {
	private val device = HIDDevice(13, "Receiver-A").apply { hardwareIdentifier = "02A1B2C3D4E5" }
	private val q = intArrayOf(512, 1024, 1024, 32767)

	@Test
	fun rejectsStaleDirectAndUnrelatedReports() = runBlocking {
		WirelessPoseMonitor.onPose(device, true, 1, q)
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("receiver-a", "02a1b2c3d4e5", 13, 100)
		}
		WirelessPoseMonitor.onPose(device, false, 1, q)
		WirelessPoseMonitor.onPose(device, true, 3, q)
		WirelessPoseMonitor.onPose(device, true, 4, IntArray(4))
		WirelessPoseMonitor.onPose(device, true, 7, intArrayOf(0, 0, 0, 1))
		for (wrong in listOf(HIDDevice(12, "Receiver-A"), HIDDevice(13, "Receiver-B"))) {
			wrong.hardwareIdentifier = device.hardwareIdentifier
			WirelessPoseMonitor.onPose(wrong, true, 1, q)
		}
		WirelessPoseMonitor.onPose(HIDDevice(13, "Receiver-A"), true, 1, q)
		val observation = check.await()
		assertFalse(observation.connected)
		assertTrue(observation.otherReceiverPose)
		assertTrue(observation.slotConflict)
		assertEquals(0, observation.peersWithPose)
	}

	@Test
	fun confirmsFreshFullAndCompressedPosesOnlyOnTheExpectedReceiver() = runBlocking {
		for (type in listOf(1, 2, 4, 7)) {
			val check = async(start = CoroutineStart.UNDISPATCHED) {
				WirelessPoseMonitor.awaitPose("receiver-a", "02a1b2c3d4e5", 13, 1000)
			}
			WirelessPoseMonitor.onPose(device, true, type, q)
			assertTrue(check.await().connected)
		}
	}

	@Test
	fun idleReceiverAnnouncementsAndPaddingDoNotCountAsTrackerReports() = runBlocking {
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("receiver-a", device.hardwareIdentifier, 13, 80)
		}
		WirelessPoseMonitor.onRegistration("Receiver-A", device.hardwareIdentifier, 13)
		WirelessPoseMonitor.onReport(device, 0, ByteArray(16), 0)
		WirelessPoseMonitor.onReport(device, 248, ByteArray(16), 0)
		val result = check.await()
		assertTrue(result.receiverSeen)
		assertFalse(result.connected || result.slotConflict)
		assertEquals(0, result.trackerReports)
		assertEquals(0, result.peersWithPose)
	}

	@Test
	fun countsTargetReportsAndDistinctActivePeersOnTheSameReceiver() = runBlocking {
		val check = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("Receiver-A", device.hardwareIdentifier, 13, 80)
		}
		val peer = HIDDevice(1, "Receiver-A").apply { hardwareIdentifier = "0123456789AB" }
		val other = HIDDevice(2, "Receiver-B").apply { hardwareIdentifier = "ABCDEF123456" }
		val reports = ByteArray(32).apply { this[18] = 33 }
		WirelessPoseMonitor.onReport(device, 0, reports, 16)
		WirelessPoseMonitor.onReport(device, 3, reports, 0)
		for (source in listOf(peer, peer, other)) {
			WirelessPoseMonitor.onReport(source, 2, reports, 16)
			WirelessPoseMonitor.onPose(source, true, 2, q)
		}
		val result = check.await()
		assertTrue(result.receiverSeen)
		assertFalse(result.connected || result.slotConflict || result.otherReceiverPose)
		assertEquals(2, result.trackerReports)
		assertEquals(1, result.peersWithPose)
	}

	@Test
	fun unknownReceiverAndReassignedSlotCannotValidateCachedIdentity() = runBlocking {
		val silent = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("Receiver-B", device.hardwareIdentifier, 13, 80)
		}
		val stale = async(start = CoroutineStart.UNDISPATCHED) {
			WirelessPoseMonitor.awaitPose("Receiver-A", device.hardwareIdentifier, 13, 80)
		}
		WirelessPoseMonitor.onRegistration("Receiver-A", "123456789ABC", 13)
		WirelessPoseMonitor.onPose(device, true, 1, q)
		assertFalse(silent.await().receiverSeen)
		assertTrue(stale.await().slotConflict)
		assertFalse(stale.await().connected)
	}
}
