package dev.slimevr.diagnostics

import com.google.flatbuffers.FlatBufferBuilder
import dev.slimevr.diagnostics.hid.SourceInfo
import dev.slimevr.diagnostics.serial.DiagnosticSerial
import dev.slimevr.diagnostics.serial.DiagnosticSerialService
import dev.slimevr.diagnostics.serial.PortInfo
import dev.slimevr.diagnostics.serial.PortKind
import dev.slimevr.diagnostics.wire.*
import dev.slimevr.protocol.ConnectionContext
import dev.slimevr.protocol.GenericConnection
import dev.slimevr.serial.SerialPort
import java.nio.ByteBuffer
import java.util.HexFormat
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.test.*
import solarxr_protocol.MessageBundle
import solarxr_protocol.rpc.RpcMessageHeader

class DiagnosticWireTest {
	private class Host : DiagnosticHost {
		override var serial: DiagnosticSerial = object : DiagnosticSerial {
			override fun ports() = emptyList<PortInfo>()
		}
		var saved: String? = null
		override fun queueTask(task: Runnable) = task.run()
		var source = SourceInfo(42, "AABBCCDDEEFF", "RECEIVER-A", 0)
		override fun sources() = listOf(source)
		override fun deviceName(hardwareId: String, name: String?, receiver: Boolean): String? {
			if (name != null) saved = name
			return saved
		}
	}

	private class Client : GenericConnection {
		override val connectionId = UUID.randomUUID()
		override val context = ConnectionContext()
		val replies = LinkedBlockingQueue<ByteBuffer>()
		override fun send(bytes: ByteBuffer) {
			replies.add(bytes)
		}
		fun next(type: Byte): DiagnosticFrame {
			val buffer = assertNotNull(replies.poll(3, TimeUnit.SECONDS))
			assertTrue(DiagnosticFrame.DiagnosticFrameBufferHasIdentifier(buffer))
			val response = DiagnosticFrame.getRootAsDiagnosticFrame(buffer)
			assertEquals(1, response.version())
			assertEquals(type, response.messageType())
			return response
		}
	}

	private val host = Host()
	private val handler = DiagnosticHandler(host)
	private val client = Client()

	private fun frame(type: Byte, version: Int = 1, body: (FlatBufferBuilder) -> Int): ByteBuffer {
		val fbb = FlatBufferBuilder(128)
		val root = DiagnosticFrame.createDiagnosticFrame(fbb, version, type, body(fbb))
		DiagnosticFrame.finishDiagnosticFrameBuffer(fbb, root)
		return fbb.dataBuffer()
	}

	private fun devices(version: Int = 1) = frame(DiagnosticMessage.SerialDevicesRequest, version) {
		SerialDevicesRequest.startSerialDevicesRequest(it)
		SerialDevicesRequest.endSerialDevicesRequest(it)
	}

	@Test
	fun deviceEnumerationIncludesSlotZeroAndUsesOnlyItsOwnConnection() {
		val other = Client()
		assertTrue(handler.receive(client, devices()))
		val packet = client.next(DiagnosticMessage.SerialDevicesResponse)
		val result = packet.message(SerialDevicesResponse()) as SerialDevicesResponse
		assertEquals(0, result.devicesLength())
		val source = result.sources(0)
		assertEquals(42L, source.deviceId())
		assertEquals("AABBCCDDEEFF", source.hardwareId())
		assertEquals("RECEIVER-A", source.hidSourceSerial())
		assertEquals(0, source.hidTrackerId())
		assertTrue(other.replies.isEmpty())
	}

	@Test
	fun widerHostIdsRoundTripWithoutApplyingTheLegacyDeviceMask() {
		host.source = SourceInfo(0xf1234567L, "AABBCCDDEEFF", "RECEIVER-B", 0x1234)
		assertTrue(handler.receive(client, devices()))
		val packet = client.next(DiagnosticMessage.SerialDevicesResponse)
		val result = packet.message(SerialDevicesResponse()) as SerialDevicesResponse
		assertEquals(0xf1234567L, result.sources(0).deviceId())
		assertEquals(0x1234, result.sources(0).hidTrackerId())
		assertFailsWith<IllegalArgumentException> { host.source.copy(id = 0x1_0000_0000L) }
		assertFailsWith<IllegalArgumentException> { host.source.copy(slot = 65536) }
	}

	@Test
	fun nameReadWriteAndClosedSession() {
		fun name(value: String?) = frame(DiagnosticMessage.SmolTrackerNameRequest) {
			SmolTrackerNameRequest.createSmolTrackerNameRequest(
				it, 4, it.createString("aabbccddeeff"), value?.let(it::createString) ?: 0, true,
			)
		}
		for (value in listOf("Test A", null)) {
			assertTrue(handler.receive(client, name(value)))
			val response = client.next(DiagnosticMessage.SmolTrackerNameResponse)
			val saved = response.message(SmolTrackerNameResponse()) as SmolTrackerNameResponse
			assertEquals("Test A", saved.name())
			assertEquals("AABBCCDDEEFF", saved.hardwareId())
			assertTrue(saved.receiver())
		}
		client.context.closed = true
		assertFalse(handler.receive(client, name("ignored")))
		assertEquals("Test A", host.saved)
		assertTrue(client.replies.isEmpty())
	}

	@Test
	fun rendererPairingBytesReachOnlyTheStubAndReportUnsupported() {
		// Same synthetic vector as the Node test. Exercises TypeScript -> Kotlin.
		val bytes = HexFormat.of().parseHex(
			"140000005344473100000a000e000c000b0004000a000000180000000000000801000e001800140010000c0008000400" +
				"0e0000001400000018000000200000002400000009030000010000004200000004000000434f4d3200000000010000004100000004000000434f4d3100000000",
		)
		assertTrue(handler.receive(client, ByteBuffer.wrap(bytes)))
		for (status in listOf(SmolPairStatus.IN_PROGRESS, SmolPairStatus.UNSUPPORTED)) {
			val reply = client.next(DiagnosticMessage.SmolPairResponse)
			val pair = reply.message(SmolPairResponse()) as SmolPairResponse
			assertEquals(777L, pair.requestId())
			assertEquals(status, pair.status())
			assertEquals(-1, pair.receiverChannel().toInt())
		}
	}

	@Test
	fun magnetometerActionIsExplicitAndRoundTripsWithFreshInfo() {
		val port = SimulatedPort("COM7", "TRACKER")
		var enabled = false
		port.reply = {
			when (it) {
				"help" -> "  mag on|off  Enable/disable magnetometer"
				"mag on" -> "Enabling magnetometer".also { enabled = true }
				else -> if (enabled) "Magnetometer: MMC5983MA (enabled)" else "Magnetometer: MMC5983MA (disabled)"
			}
		}
		host.serial = DiagnosticSerialService(Any(), { false }, { listOf(port) }, clock = VirtualSerialClock())
		fun request(action: Int): SmolFirmwareReadResponse {
			assertTrue(handler.receive(client, frame(DiagnosticMessage.SmolFirmwareReadRequest) {
				SmolFirmwareReadRequest.createSmolFirmwareReadRequest(
					it, 42, it.createString("COM7"), it.createString("TRACKER"), it.createString("first"), false, false, action,
				)
			}))
			return client.next(DiagnosticMessage.SmolFirmwareReadResponse).message(SmolFirmwareReadResponse()) as SmolFirmwareReadResponse
		}
		assertNull(request(255).rawOutput())
		assertEquals(0, port.opens)
		assertEquals(SmolMagnetometerResult.NONE, request(SmolMagnetometerAction.READ_ONLY).magnetometerResult())
		assertFalse(enabled)
		val result = request(SmolMagnetometerAction.ENABLE)
		assertEquals(SmolMagnetometerResult.VERIFIED, result.magnetometerResult())
		assertTrue(result.rawOutput()!!.contains("MMC5983MA (enabled)"))
		assertEquals(listOf("info", "info", "help", "mag on", "info"), port.commands)
	}

	@Test
	fun simulatedAttachmentRoundTripsFromDeviceListToFirmwareReply() {
		val port = SimulatedPort("COM5", "EXAMPLE", PortKind.SMOL_RECEIVER)
		port.reply = { if (it == "list") "Stored devices:\n02A1B2C3D4E5" else "RF Channel: 84" }
		host.serial = DiagnosticSerialService(Any(), { false }, { listOf(port) }, clock = VirtualSerialClock())
		assertTrue(handler.receive(client, devices()))
		val packet = client.next(DiagnosticMessage.SerialDevicesResponse)
		val result = packet.message(SerialDevicesResponse()) as SerialDevicesResponse
		val device = assertNotNull(result.devices(0))
		assertEquals(SerialDeviceType.HID_RECEIVER, device.type())
		assertEquals("slot-COM5", device.port())
		assertEquals("COM5", device.name())
		val usb = assertNotNull(device.usbInfo())
		assertEquals(0x7690, usb.productId())
		assertEquals("EXAMPLE", usb.serialNumber())
		assertEquals("first", usb.arrivedAt())
		assertEquals(0, port.opens)
		assertTrue(handler.receive(client, frame(DiagnosticMessage.SmolFirmwareReadRequest) {
			SmolFirmwareReadRequest.createSmolFirmwareReadRequest(
				it, 21, it.createString(device.name()!!), it.createString(usb.serialNumber()!!),
				it.createString(usb.arrivedAt()!!), false, false, SmolMagnetometerAction.READ_ONLY,
			)
		}))
		val reply = client.next(DiagnosticMessage.SmolFirmwareReadResponse)
		val firmware = reply.message(SmolFirmwareReadResponse()) as SmolFirmwareReadResponse
		assertEquals(21L, firmware.requestId())
		assertTrue(firmware.rawOutput()!!.endsWith("Stored devices:\n02A1B2C3D4E5"))
		assertEquals(listOf("info", "list"), port.commands)
		assertFalse(port.isOpen)
	}

	@Test
	fun hostDistinguishesSmolFromOtherSupportedHidDevices() {
		fun kind(vid: Int, pid: Int) = object : SerialPort() {
			override val portLocation = "slot"
			override val descriptivePortName = "device"
			override val vendorId = vid
			override val productId = pid
		}.diagnosticPort().kind
		assertEquals(PortKind.SMOL_RECEIVER, kind(0x1209, 0x7690))
		assertEquals(PortKind.SMOL_TRACKER, kind(0x1209, 0x7692))
		assertEquals(PortKind.OTHER_RECEIVER, kind(0x4E76, 0xD2D1))
		assertEquals(PortKind.SERIAL, kind(0x1A86, 0x7523))
	}

	@Test
	fun firmwareAndSerialResponsesKeepIndependentIds() {
		val other = Client()
		assertTrue(handler.receive(client, frame(DiagnosticMessage.SmolFirmwareReadRequest) {
			SmolFirmwareReadRequest.createSmolFirmwareReadRequest(it, 14, it.createString("COM1"), 0, 0, false, false, SmolMagnetometerAction.READ_ONLY)
		}))
		assertTrue(handler.receive(other, frame(DiagnosticMessage.SmolConsoleRequest) {
			SmolConsoleRequest.createSmolConsoleRequest(it, 22, it.createString("COM2"), 0, 0, it.createString("open"), 0)
		}))
		val firmware = client.next(DiagnosticMessage.SmolFirmwareReadResponse)
		assertEquals(14L, (firmware.message(SmolFirmwareReadResponse()) as SmolFirmwareReadResponse).requestId())
		val console = other.next(DiagnosticMessage.SmolConsoleResponse)
		val reply = console.message(SmolConsoleResponse()) as SmolConsoleResponse
		assertEquals(22L, reply.session())
		assertEquals("COM2", reply.port())
		assertEquals("unsupported", reply.state())
	}

	@Test
	fun rejectsWrongVersionInvalidFramesAndResponses() {
		val damaged = devices()
		damaged.putInt(damaged.position(), Int.MAX_VALUE)
		for (bytes in listOf(
			devices(2), damaged, ByteBuffer.allocate(4), ByteBuffer.allocate(65537),
			frame(DiagnosticMessage.SmolPairResponse) {
				SmolPairResponse.startSmolPairResponse(it)
				SmolPairResponse.endSmolPairResponse(it)
			},
		)) assertFalse(handler.receive(client, bytes))
		assertTrue(client.replies.isEmpty())
	}

	@Test
	fun solarXrMessagesNeverInvokeDiagnosticsEvenAtFormerExtensionIds() {
		for (id in listOf(1, 8, 14, 86) + (87..99)) {
			val fbb = FlatBufferBuilder(128)
			RpcMessageHeader.startRpcMessageHeader(fbb)
			RpcMessageHeader.addMessageType(fbb, id.toByte())
			val header = RpcMessageHeader.endRpcMessageHeader(fbb)
			val messages = MessageBundle.createRpcMsgsVector(fbb, intArrayOf(header))
			fbb.finish(MessageBundle.createMessageBundle(fbb, 0, messages, 0))
			assertFalse(handler.receive(client, fbb.dataBuffer()))
		}
		assertNull(host.saved)
		assertTrue(client.replies.isEmpty())
	}
}
