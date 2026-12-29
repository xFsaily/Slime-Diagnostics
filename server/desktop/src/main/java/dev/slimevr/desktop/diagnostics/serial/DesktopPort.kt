package dev.slimevr.desktop.diagnostics.serial

import com.fazecast.jSerialComm.SerialPort
import com.sun.jna.Platform
import dev.slimevr.desktop.serial.SerialPortWrapper
import dev.slimevr.diagnostics.diagnosticPort
import dev.slimevr.diagnostics.serial.ConsoleWire
import dev.slimevr.diagnostics.serial.SerialLink
import dev.slimevr.diagnostics.serial.SerialUsbInfo
import dev.slimevr.serial.SerialHandler
import dev.slimevr.tracking.trackers.hid.HIDCommon
import java.util.Locale

private val usbInterfaceNumber = Regex("MI_[0-9a-f]{2}", RegexOption.IGNORE_CASE)

/** Keep the native handle associated with the same USB snapshot used to select the port. */
internal class DesktopPort(val wrapper: SerialPortWrapper, usb: SerialUsbInfo? = null) : SerialLink {
	private val port = wrapper.port
	override val info = wrapper.diagnosticPort(port.systemPortName, usb)
	override fun openConsole(): ConsoleWire = DesktopConsoleWire(port)

	override fun openPort(): Boolean {
		port.setBaudRate(115200)
		port.setComPortTimeouts(SerialPort.TIMEOUT_NONBLOCKING, 0, 0)
		return port.openPort()
	}

	override val isOpen get() = port.isOpen
	override fun setDTR() = port.setDTR()
	override fun setRTS() = port.setRTS()
	override fun flushIOBuffers() { port.flushIOBuffers() }
	override fun writeBytes(bytes: ByteArray) = port.writeBytes(bytes, bytes.size)
	override fun bytesAvailable() = port.bytesAvailable()
	override fun readBytes(buffer: ByteArray, count: Int) = port.readBytes(buffer, count)
	override fun closePort() = port.closePort()
}

internal object DesktopPorts {
	fun unlisted(name: String) = SerialPort.getCommPorts()
		.firstOrNull { it.systemPortName.equals(name, ignoreCase = true) }
		?.let { DesktopPort(SerialPortWrapper(it)) }

	fun scan(): List<DesktopPort> {
		val ports = SerialPort.getCommPorts().map { SerialPortWrapper(it) }
			.filter { SerialHandler.isKnownBoard(it) || HIDCommon.matchesAny(it.vendorId, it.productId) }
		val windowsInfo = if (Platform.isWindows() && ports.isNotEmpty()) {
			WindowsSerialDeviceInfo.readPresent(ports.map { it.port.systemPortName.uppercase(Locale.ROOT) }.toSet())
		} else {
			null
		}
		return ports
			.mapNotNull { wrapper ->
				val port = wrapper.port
				val info = windowsInfo?.get(port.systemPortName.uppercase(Locale.ROOT))
				// jSerialComm can still list a COM port after Windows has removed the device.
				if (windowsInfo != null && info == null) return@mapNotNull null
				val serial = (info?.serialNumber ?: port.serialNumber)?.trim()?.takeUnless {
					it.isEmpty() || it.equals("unknown", ignoreCase = true) || usbInterfaceNumber.matches(it)
				}
				DesktopPort(wrapper, (info ?: SerialUsbInfo()).copy(serialNumber = serial))
			}
	}
}
