package dev.slimevr.serial

import dev.slimevr.diagnostics.serial.*
import dev.slimevr.diagnostics.wire.SmolPairStatus
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// Synthetic tracker 02A1B2C3D4E5 has a fixed legacy CRC byte of BE.
class SmolPairCompatibilityTest {
	@Test
	fun bootloaderBannerDoesNotCompleteInfoBeforeRadioFields() {
		val partial = "SlimeVR-Tracker-nRF 0.1.3\nBoard: promicro_uf2\nBootloader: UF2 Bootloader 0.11.0\n"
		assertEquals(false, SmolPairing.hasRadioInfo(partial))
		val device = partial + "Device address : 123456789ABC\r\n"
		assertEquals(false, SmolPairing.hasRadioInfo(device))
		assertTrue(SmolPairing.hasRadioInfo(device + "Channel frequency: 2400"))
		assertTrue(SmolPairing.hasRadioInfo(device + "RF Channel: 84 (default)"))
	}

	private class Rig(val newTracker: Boolean, val newReceiver: Boolean) {
		val writes = mutableListOf<String>()
		var addCount = 0
		var saved = false
		var frequency = "2400"
		var receiverFrequency: String? = null
		var preRegistered = false
		var receiverId = "02B202CAFE02"
		var setHelp = if (newTracker) "set <address> <id>" else "set <address>"
		var after = "02A1B2C3D4E5"
		var addReply = if (newReceiver) "Added device on id 10 with address 02A1B2C3D4E5" else "Pair the device with 02B202CAFE020ABE"
		var setReply = ""
		var switchReceiver = false
		val otherSlots = (1..10).joinToString("\n") { "%012X".format(it) }
		fun radio(modern: Boolean) = if (modern) "Channel frequency: $frequency" else "RF Channel: 84 (default)"
		fun tracker(cmd: String, timeout: Long): String = when (cmd) {
			"info" -> (if (newTracker) "Bootloader: UF2 Bootloader 0.11.0\r\n" else "") +
				"Device address: 02A1B2C3D4E5\r\nReceiver address: ${if (saved) receiverId else "None"}\r\n" +
				"Tracker ID: ${if (saved) "10" else "None"}\r\n${radio(newTracker)}\r\nIMU: LSM6DSV"
			"help" -> "  $setHelp         Manually set receiver\npair   Enter pairing mode"
			else -> {
				require(timeout > 0)
				writes.add(cmd)
				val expected = if (newTracker) "set 000002b202cafe02 10" else "set 02b202cafe020abe"
				if (cmd != expected) error("Unexpected write: $cmd")
				saved = setReply.isEmpty()
				setReply
			}
		}
		fun receiver(cmd: String, timeout: Long): String {
			require(timeout > 0)
			return when (cmd) {
				"info" -> "Device address: ${if (switchReceiver && addCount != 0) "999999999999" else receiverId}\n${radio(newReceiver).replace(frequency, receiverFrequency ?: frequency)}"
				"help" -> "add <address>    Manually add a device\npair   Enter pairing mode"
				"list" -> "Stored devices:\r\n$otherSlots\r\n" + if (addCount > 0 || preRegistered) after else ""
				"add 02a1b2c3d4e5" -> {
					addCount++
					addReply
				}
				else -> error("Unexpected receiver command: $cmd")
			}
		}
		fun run() = SmolPairing.pair(::tracker, ::receiver) { _, _ -> }
	}

	private fun verify(tracker: Boolean, receiver: Boolean) {
		val rig = Rig(tracker, receiver)
		val result = rig.run()
		assertEquals(SmolPairStatus.SUCCESS, result.status)
		assertEquals(10, result.trackerSlot)
		assertEquals(if (tracker) 0 else 84, result.trackerChannel)
		assertEquals(if (receiver) 0 else 84, result.receiverChannel)
		assertEquals(SmolPairStatus.SUCCESS, rig.run().status)
		assertEquals(1, rig.writes.size)
		assertEquals(1, rig.addCount)
	}

	@Test fun oldOld() = verify(false, false)
	@Test fun oldNew() = verify(false, true)
	@Test fun newOld() = verify(true, false)
	@Test fun newNew() = verify(true, true)

	@Test
	fun silentAddUsesVerifiedRosterAndMHzFormats() {
		for ((freq, expected) in listOf("2400 MHz" to 0, "2484MHz" to 84, "2500" to 100, "2501" to null)) {
			val rig = Rig(true, true)
			rig.frequency = freq
			if (expected != null) rig.addReply = ""
			val result = rig.run()
			assertEquals(SmolPairStatus.SUCCESS, result.status)
			assertEquals(expected, result.receiverChannel)
		}
	}

	@Test
	fun retriesAfterTheOldSoftwareRegisteredOnlyTheReceiver() {
		val rig = Rig(true, true)
		rig.preRegistered = true
		rig.addReply = "Device 02A1B2C3D4E5 is already stored with id 10"
		rig.receiverFrequency = "2484 MHz"
		val result = rig.run()
		assertEquals(SmolPairStatus.SUCCESS, result.status)
		assertEquals(0, result.trackerChannel)
		assertEquals(84, result.receiverChannel)
		assertEquals(listOf("set 000002b202cafe02 10"), rig.writes)
	}

	@Test
	fun conflictingOrIncompleteRegistrationDoesNotWrite() {
		val failures = listOf(
			Rig(true, true).apply { after = "" },
			Rig(false, true).apply { after = "00000000000A\n02A1B2C3D4E5" },
			Rig(true, true).apply { after = "ABC\n02A1B2C3D4E5" },
			Rig(true, true).apply { addReply = "Device 02A1B2C3D4E5 is already stored with id 4" },
			Rig(true, true).apply { addReply = "Added device on id 10 with address FFFFFFFFFFFF" },
			Rig(true, true).apply { addReply = "Pair the device with 1234" },
			Rig(true, true).apply { addReply = "Invalid address" },
			Rig(false, false).apply { addReply = "" },
			Rig(true, false).apply { addReply = "Pair the device with 02B202CAFE0203BE" },
		)
		for (rig in failures) {
			assertEquals(SmolPairStatus.RECEIVER_REJECTED, rig.run().status)
			assertTrue(rig.writes.isEmpty())
		}
	}

	@Test
	fun rejectUnknownSetAndReceiverSwap() {
		val rig = Rig(true, true)
		rig.setHelp = "set <address> <unknown>"
		assertEquals(SmolPairStatus.UNSUPPORTED, rig.run().status)
		assertEquals(0, rig.addCount)
		rig.setHelp = "set <address> <id>"
		rig.switchReceiver = true
		assertEquals(SmolPairStatus.DEVICE_CHANGED, rig.run().status)
		assertTrue(rig.writes.isEmpty())
	}

	@Test
	fun writeRejectionIsNotRetriedWithAnUnverifiedCommand() {
		val rig = Rig(true, true)
		rig.setReply = "Invalid number of arguments"
		assertEquals(SmolPairStatus.TRACKER_UNCONFIRMED, rig.run().status)
		assertEquals(1, rig.writes.size)
	}
}
