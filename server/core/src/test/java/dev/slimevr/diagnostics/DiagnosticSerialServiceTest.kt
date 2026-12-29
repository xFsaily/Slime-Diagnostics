package dev.slimevr.diagnostics

import dev.slimevr.diagnostics.serial.*
import dev.slimevr.diagnostics.wire.SmolMagnetometerResult
import dev.slimevr.diagnostics.wire.SmolPairStatus
import dev.slimevr.serial.SmolPairingTest
import java.io.IOException
import kotlin.test.*

class DiagnosticSerialServiceTest {
	private val tracker = SimulatedPort("COM1", "ONE")
	private val receiver = SimulatedPort("COM2", "TWO", PortKind.SMOL_RECEIVER)
	private val ports = mutableListOf(tracker, receiver)
	private var legacyPort: String? = null
	private val clock = VirtualSerialClock()
	private val service = DiagnosticSerialService(Any(), { it == legacyPort }, { ports }, { tracker }, clock)
	private fun auto() = service.readSmolFirmware("com1", "one", "first")
	private fun mag(enabled: Boolean) = service.readSmolFirmware("COM1", "ONE", "first", magnetometerEnabled = enabled)
	private fun pair() = service.pairSmolTracker(
		SmolPairDevice("com1", "ONE"), SmolPairDevice("COM2", "two"), 1L,
	) { _, _ -> }

	@Test
	fun magnetometerReadbackReplacesCacheAndRestoresOnlyTheBorrowedConsole() {
		var state = "disabled"
		tracker.reply = {
			when (it) {
				"info" -> "IMU: LSM6DSV\r\nMagnetometer: MMC5983MA ($state)\r\nRF Channel: 84"
				"help" -> "  mag on|off                 Enable/disable magnetometer"
				"mag on" -> "Enabling magnetometer".also { state = "enabled" }
				"mag off" -> "Disabling magnetometer".also { state = "disabled" }
				else -> error(it)
			}
		}
		assertTrue(auto().output!!.contains("(disabled)"))
		tracker.listen(service)
		receiver.listen(service)
		assertEquals(SmolMagnetometerResult.VERIFIED, mag(true).magnetometerResult)
		assertEquals(listOf("info", "info", "help", "mag on", "info"), tracker.commands)
		assertEquals(listOf("open", "suspended", "open"), tracker.events)
		assertEquals(listOf("open"), receiver.events)
		val cached = auto()
		assertTrue(cached.output!!.contains("(enabled)"))
		assertEquals(SmolMagnetometerResult.NONE, cached.magnetometerResult)
		assertEquals(SmolMagnetometerResult.VERIFIED, mag(true).magnetometerResult)
		assertEquals(1, tracker.commands.count { it == "mag on" })
		assertEquals(SmolMagnetometerResult.VERIFIED, mag(false).magnetometerResult)
		assertTrue(auto().output!!.contains("(disabled)"))
		assertEquals(1, tracker.commands.count { it == "mag off" })
		assertTrue(tracker.isOpen && receiver.isOpen)
	}

	@Test
	fun magnetometerRejectsUnboundChangedBusyOrNonTrackerTargets() {
		service.readSmolFirmware("COM1", null, null, magnetometerEnabled = true)
		service.readSmolFirmware("COM1", "TWO", "first", magnetometerEnabled = true)
		service.readSmolFirmware("COM1", "ONE", "old", magnetometerEnabled = true)
		service.readSmolFirmware("COM1", "ONE", "first", enterDfu = true, magnetometerEnabled = true)
		service.readSmolFirmware("COM1", "ONE", "first", freshInfo = true, magnetometerEnabled = false)
		service.readSmolFirmware("COM2", "TWO", "first", magnetometerEnabled = false)
		legacyPort = "COM1"
		assertTrue(mag(true).portBusy)
		assertEquals(0, tracker.opens + receiver.opens)
	}

	@Test
	fun magnetometerRequiresModelAndAnAdvertisedSwitch() {
		for (line in listOf(
			"None (disabled)", "Not searching (disabled)", "unavailable in this firmware", "MMC5983MA",
			"MMC5983MA (disabled)", "MMC5983MA (disabled)\nSlimeVR-SuperMini-RF-Test 0.3.0",
			"MMC5983MA (disabled)\nMagnetometer: MMC5983MA (enabled)",
		)) {
			tracker.reply = { if (it == "info") "Magnetometer: $line" else "mag cal   calibrate" }
			assertEquals(SmolMagnetometerResult.UNSUPPORTED, mag(true).magnetometerResult)
			assertFalse(tracker.isOpen)
		}
		assertEquals(1, tracker.commands.count { it == "help" })
		assertTrue(tracker.commands.all { it == "info" || it == "help" })
	}

	@Test
	fun magnetometerInterruptedReadbackInvalidatesTheOldSnapshot() {
		var writeSent = false
		tracker.reply = {
			when (it) {
				"info" -> if (writeSent) throw IOException("disconnected") else "Magnetometer: MMC5983MA (disabled)"
				"help" -> "mag on|off"
				"mag on" -> "Enabling magnetometer".also { writeSent = true }
				else -> error(it)
			}
		}
		assertTrue(auto().output!!.contains("(disabled)"))
		assertFailsWith<IOException> { mag(true) }
		assertFalse(tracker.isOpen)
		tracker.reply = { "Magnetometer: MMC5983MA (enabled)" }
		assertTrue(auto().output!!.contains("(enabled)"))
		assertEquals(1, tracker.commands.count { it == "mag on" })
	}

	@Test
	fun magnetometerCommandEchoDoesNotCountAsConfirmationOrTriggerAnotherWrite() {
		for (response in listOf("disabled", "delayed", "timeout")) {
			var reads = 0
			tracker.commands.clear()
			tracker.reply = {
				when (it) {
					"info" -> when {
						++reads == 1 -> "Magnetometer: MMC5983MA (disabled)"
						response == "timeout" -> ""
						response == "delayed" && reads == 3 -> "Magnetometer: MMC5983MA (enabled)"
						else -> "Magnetometer: MMC5983MA (disabled)"
					}
					"help" -> "mag on|off"
					"mag on" -> "Enabling magnetometer"
					else -> error(it)
				}
			}
			val result = mag(true)
			val expected = if (response == "delayed") SmolMagnetometerResult.VERIFIED else SmolMagnetometerResult.UNCONFIRMED
			assertEquals(expected, result.magnetometerResult)
			assertEquals(listOf("info", "help", "mag on", "info", "info"), tracker.commands)
			assertFalse(tracker.isOpen)
			if (response == "timeout") assertNull(auto().output)
		}
	}

	@Test
	fun enumerationAndAttachmentCacheNeverOpenUnexpectedDevices() {
		service.onScan(service.ports())
		assertEquals(0, tracker.opens)
		assertNotNull(auto().output)
		assertNotNull(auto().output)
		assertEquals(listOf("info"), tracker.commands)
		ports.remove(tracker)
		service.onScan(service.ports())
		assertNull(auto().output)
		assertFalse(service.readSmolFirmware("COM1", "ONE", "first", enterDfu = true).dfuSent)
		assertEquals(1, tracker.opens)
		ports.add(tracker)
		assertNotNull(auto().output)
		assertEquals(2, tracker.opens)
		tracker.info = tracker.info.copy(usbInfo = SerialUsbInfo(serialNumber = "ONE", arrivedAt = "second"))
		assertNull(auto().output)
		assertFalse(service.readSmolFirmware("COM1", "ONE", "first", enterDfu = true).dfuSent)
		assertFalse(service.readSmolFirmware("COM1", null, null, enterDfu = true).dfuSent)
		assertEquals(2, tracker.opens)
		assertNotNull(service.readSmolFirmware("COM1", "ONE", "second").output)
		assertEquals(3, tracker.opens)
	}

	@Test
	fun manualBorrowAndDfuLeaveTheOtherPortRunning() {
		tracker.listen(service)
		receiver.listen(service)
		assertTrue(auto().portBusy)
		assertNotNull(service.readSmolFirmware("COM1", null, null).output)
		assertEquals(listOf("info", "uptime"), tracker.commands)
		assertEquals(listOf("open", "suspended", "open"), tracker.events)
		assertTrue(service.readSmolFirmware("COM1", "ONE", "first", enterDfu = true).dfuSent)
		assertEquals("dfu", tracker.events.last())
		assertFalse(tracker.isOpen)
		assertFalse(service.consoles.busy("COM1"))
		assertEquals(listOf("open"), receiver.events)
		assertTrue(receiver.isOpen)
		assertNotNull(auto().output)
		assertEquals(listOf("info", "uptime", "dfu", "info"), tracker.commands)
	}

	@Test
	fun replacementAndOtherHidProductsAreNeverSentSmolCommands() {
		tracker.listen(service)
		tracker.info = tracker.info.copy(usbInfo = SerialUsbInfo(serialNumber = "NEW"))
		service.onScan(service.ports())
		assertEquals("disconnected", tracker.events.last())
		assertEquals(SmolPairStatus.DEVICE_CHANGED, pair().status)
		tracker.info = tracker.info.copy(kind = PortKind.OTHER_TRACKER)
		assertNull(service.readSmolFirmware("COM1", null, null).output)
		receiver.info = receiver.info.copy(kind = PortKind.OTHER_RECEIVER)
		assertFalse(service.readSmolFirmware("COM2", "TWO", "first", enterDfu = true).dfuSent)
		assertTrue(tracker.commands.isEmpty() && receiver.commands.isEmpty())
	}

	@Test
	fun occupiedOrFailingSecondPortReleasesTheWholePair() {
		legacyPort = "COM2"
		assertEquals(SmolPairStatus.PORT_BUSY, pair().status)
		assertEquals(0, tracker.opens)
		legacyPort = null
		receiver.occupied = true
		assertEquals(SmolPairStatus.PORT_BUSY, pair().status)
		assertFalse(tracker.isOpen)
		receiver.occupied = false
		tracker.shortenedWrite = true
		assertFailsWith<IOException> { pair() }
		assertFalse(tracker.isOpen || receiver.isOpen)
		assertFalse(service.consoles.busy("COM1") || service.consoles.busy("COM2"))
	}

	@Test
	fun pairingVerifiesSlotAndRefreshesBothCachedReaders() {
		val devices = SmolPairingTest.Devices()
		val slots = mutableListOf<Triple<String, Int, String>>()
		tracker.reply = { devices.tracker(it, 2500L) }
		receiver.reply = { devices.receiver(it, 2500L) }
		service.onVerifiedSlot = { serial, slot, address -> slots.add(Triple(serial, slot, address)) }
		assertTrue(auto().output!!.contains("Receiver address: None"))
		assertFalse(service.readSmolFirmware("COM2", "TWO", "first").output!!.contains("02A1B2C3D4E5"))
		assertEquals(SmolPairStatus.SUCCESS, pair().status)
		assertEquals(Triple("two", 1, "02A1B2C3D4E5"), slots.last())
		assertTrue(auto().output!!.contains("Receiver address: 02B101CAFE01"))
		assertTrue(service.readSmolFirmware("COM2", "TWO", "first").output!!.contains("02A1B2C3D4E5"))
		slots.clear()
		assertEquals(SmolPairStatus.SUCCESS, pair().status)
		assertEquals(1, slots.size)
		assertEquals(1, devices.addCommands)
		assertFalse(tracker.isOpen || receiver.isOpen)
	}
}
