package dev.slimevr.desktop.diagnostics.serial

import com.fazecast.jSerialComm.SerialPort
import com.fazecast.jSerialComm.SerialPortDataListener
import com.fazecast.jSerialComm.SerialPortEvent
import dev.slimevr.diagnostics.serial.ConsoleOpenFailure
import dev.slimevr.diagnostics.serial.ConsoleTarget
import dev.slimevr.diagnostics.serial.ConsoleWire
import dev.slimevr.diagnostics.logging.TestDebugLog
import dev.slimevr.tracking.trackers.hid.HIDCommon
import java.io.ByteArrayOutputStream

internal class DesktopConsoleWire(private val port: SerialPort) : ConsoleWire, SerialPortDataListener {
	private val buffer = ByteArray(8192)
	private val tail = ByteArrayOutputStream()
	private var lastRead = 0L
	@Volatile private var detached = false

	init {
		port.setBaudRate(115200)
		port.setComPortTimeouts(SerialPort.TIMEOUT_NONBLOCKING, 0, 0)
		port.clearRTS()
		port.clearDTR()
		if (!port.openPort()) {
			TestDebugLog.record("serial.failed", "port" to port.systemPortName, "code" to port.lastErrorCode)
			throw ConsoleOpenFailure("occupied")
		}
		try {
			if (!port.addDataListener(this)) throw ConsoleOpenFailure("failed")
			if (HIDCommon.matchesAny(port.vendorID, port.productID)) port.setDTR()
			TestDebugLog.record("serial.opened", "port" to port.systemPortName, "mode" to "console")
		} catch (e: Exception) {
			close()
			throw e
		}
	}

	override fun getListeningEvents() = SerialPort.LISTENING_EVENT_PORT_DISCONNECTED
	override fun serialEvent(event: SerialPortEvent) { detached = true }

	override fun read(): String? {
		if (detached || !port.isOpen) return null
		val available = port.bytesAvailable()
		if (available < 0) return null
		if (available > 0) {
			val count = port.readBytes(buffer, minOf(available, buffer.size))
			if (count < 0) return null
			lastRead = System.nanoTime()
			val end = (count - 1 downTo 0).firstOrNull { buffer[it] == 10.toByte() }
			if (end != null) {
				tail.write(buffer, 0, end + 1)
				val text = flushTail()
				tail.write(buffer, end + 1, count - end - 1)
				return text
			}
			tail.write(buffer, 0, count)
		}
		return if (tail.size() >= buffer.size || (tail.size() > 0 && System.nanoTime() - lastRead > 150_000_000L)) flushTail() else ""
	}

	private fun flushTail() = tail.toString(Charsets.UTF_8).trimEnd('\r', '\n').also { tail.reset() }

	override fun write(command: String): Boolean {
		if (detached || !port.isOpen) return false
		val bytes = (command + "\r\n").encodeToByteArray()
		return port.writeBytes(bytes, bytes.size) == bytes.size
	}

	override fun close() {
		try {
			port.removeDataListener()
		} finally {
			port.closePort()
			TestDebugLog.record("serial.closed", "port" to port.systemPortName, "mode" to "console")
		}
	}
}
