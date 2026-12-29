package dev.slimevr.diagnostics.serial

import dev.slimevr.diagnostics.wire.SmolMagnetometerResult
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.TimeUnit

internal class SmolFirmwareReader(private val clock: SerialClock) {
	private val ansi = Regex("\\x1B\\[[0-?]*[ -/]*[@-~]")
	private val logPrefix = Regex("^\\[\\d+:\\d+:\\d+")

	fun read(port: SerialLink, receiver: Boolean, automatic: Boolean): SmolFirmwareReadResult {
		if (!open(port)) return SmolFirmwareReadResult(portBusy = true)
		try {
			val info = query(port, "info", 2500)
			if (info.isBlank()) return SmolFirmwareReadResult()
			val output = buildString {
				append("> info\n").append(info)
				if (!automatic) appendOptional(port, "uptime", 1200)
				// Read the saved roster once on attachment, while the receiver port is already open.
				if (receiver) appendOptional(port, "list", 1500)
			}
			return SmolFirmwareReadResult(output)
		} finally {
			port.closePort()
		}
	}

	private val magInfo = Regex("""(?im)^[ \t]*Magnetometer:[ \t]*((?=[\w.-]*\d)[\w.-]+)[ \t]*\((enabled|disabled)\)[ \t]*$""")
	private val magHelp = Regex("""(?im)^[ \t]*mag[ \t]+on\|off(?:\s|$)""")

	fun setMagnetometer(port: SerialLink, enabled: Boolean): SmolFirmwareReadResult {
		if (!open(port)) return SmolFirmwareReadResult(portBusy = true)
		try {
			val before = query(port, "info", 2500)
			if (!before.contains("Magnetometer:", ignoreCase = true)) {
				return SmolFirmwareReadResult(magnetometerResult = SmolMagnetometerResult.UNCONFIRMED)
			}
			val sensor = magInfo.findAll(before).singleOrNull()
			val desired = if (enabled) "enabled" else "disabled"
			fun snapshot(info: String, status: Int) = SmolFirmwareReadResult("> info\n$info", magnetometerResult = status)
			if (sensor == null || before.contains("RF-Test", ignoreCase = true)) {
				return snapshot(before, SmolMagnetometerResult.UNSUPPORTED)
			}
			if (sensor.groupValues[2].equals(desired, true)) return snapshot(before, SmolMagnetometerResult.VERIFIED)
			// Some firmware reports a sensor but offers no serial toggle. Never probe by writing.
			if (!magHelp.containsMatchIn(query(port, "help", 1600))) {
				return snapshot(before, SmolMagnetometerResult.UNSUPPORTED)
			}
			query(port, if (enabled) "mag on" else "mag off", 1400)
			// The command echo precedes the hardware change. Retry only the read, never the write.
			var latest: String? = null
			repeat(2) {
				if (it > 0) clock.sleep(350)
				val info = query(port, "info", 2500)
				val readback = magInfo.findAll(info).singleOrNull()
				if (readback != null && readback.groupValues[1].equals(sensor.groupValues[1], true)) {
					latest = info
					if (readback.groupValues[2].equals(desired, true)) return snapshot(info, SmolMagnetometerResult.VERIFIED)
				}
			}
			return SmolFirmwareReadResult(latest?.let { "> info\n$it" }, magnetometerResult = SmolMagnetometerResult.UNCONFIRMED)
		} finally {
			port.closePort()
		}
	}

	fun enterDfu(port: SerialLink): SmolFirmwareReadResult {
		if (!open(port)) return SmolFirmwareReadResult(portBusy = true)
		try {
			val command = "dfu\r\n".encodeToByteArray()
			val sent = port.writeBytes(command) == command.size
			if (sent) clock.sleep(150)
			return SmolFirmwareReadResult(dfuSent = sent)
		} finally {
			port.closePort()
		}
	}

	fun open(port: SerialLink): Boolean {
		if (!port.openPort()) return false
		try {
			port.setDTR()
			port.setRTS()
			clock.sleep(250)
			return true
		} catch (e: Exception) {
			port.closePort()
			throw e
		}
	}

	private fun StringBuilder.appendOptional(port: SerialLink, command: String, timeoutMs: Long) {
		val response = try {
			query(port, command, timeoutMs)
		} catch (_: IOException) {
			return
		}
		if (response.isNotBlank()) append("\n\n> ").append(command).append('\n').append(response)
	}

	fun query(port: SerialLink, command: String, timeoutMs: Long): String {
		port.flushIOBuffers()
		val request = "$command\r\n".encodeToByteArray()
		if (port.writeBytes(request) != request.size) throw IOException("Could not send ${command.substringBefore(' ')}")
		val output = ByteArrayOutputStream()
		val buffer = ByteArray(1024)
		val start = clock.nanoTime()
		var lastData = start
		var receivedReply = false
		var quietMs = 200L
		while (TimeUnit.NANOSECONDS.toMillis(clock.nanoTime() - start) < timeoutMs && output.size() < 65536) {
			val available = port.bytesAvailable()
			if (available < 0) throw IOException("Serial port disconnected")
			if (available > 0) {
				val count = port.readBytes(buffer, minOf(available, buffer.size))
				if (count < 0) throw IOException("Serial port disconnected")
				if (count > 0) {
					output.write(buffer, 0, count)
					lastData = clock.nanoTime()
					if (!receivedReply) {
						val text = ansi.replace(output.toString(Charsets.UTF_8), "")
						receivedReply = text.substringBeforeLast('\n', "").lineSequence().any {
							val line = it.trim()
							line.isNotEmpty() && line != command && !logPrefix.containsMatchIn(line)
						}
					}
				}
			} else if (receivedReply && TimeUnit.NANOSECONDS.toMillis(clock.nanoTime() - lastData) >= quietMs) {
				// A firmware banner or the bootloader line can arrive before the radio
				// section. Give a split info reply extra time without resending commands.
				if (command == "info" && quietMs == 200L &&
					!SmolPairing.hasRadioInfo(ansi.replace(output.toString(Charsets.UTF_8), "")) &&
					!output.toString(Charsets.UTF_8).contains("RF INFO protocol=1 ")
				) {
					quietMs = 650L
				} else {
					break
				}
			}
			clock.sleep(10)
		}
		return ansi.replace(output.toString(Charsets.UTF_8), "").trimEnd()
	}
}
