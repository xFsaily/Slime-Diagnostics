package dev.slimevr.diagnostics.hid

import io.github.axisangles.ktmath.Quaternion
import io.github.axisangles.ktmath.Quaternion.Companion.fromRotationVector
import io.github.axisangles.ktmath.Vector3
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * SlimeVR 16-byte HID format. Reuse one decoder per reader, consume the result synchronously.
 * No native handle, host device ID, tracker object or retained input buffer lives here.
 */
class LegacyHidReport {
	companion object {
		const val SIZE = 16
		const val REGISTRATION = 255
		private val axesOffset = fromRotationVector(-PI.toFloat() / 2, 0f, 0f)

		fun isTrackerReport(type: Int, data: ByteArray, offset: Int): Boolean {
			if (offset < 0 || offset > data.size - SIZE) return false
			if (type != 0) return type in 1..7
			for (i in offset + 2 until offset + SIZE) if (data[i].toInt() != 0) return true
			return false
		}

		fun hasPoseData(type: Int, q: IntArray) = when (type) {
			1, 4 -> q[0] != 0 || q[1] != 0 || q[2] != 0 || q[3] != 0
			// A compressed report does not overwrite the fourth scratch word.
			2, 7 -> q[0] != 0 || q[1] != 0 || q[2] != 0
			else -> false
		}

		internal fun address(data: ByteArray, offset: Int): String {
			var value = 0L
			for (i in offset + 7 downTo offset + 2) value = (value shl 8) or (data[i].toLong() and 255L)
			return value.toString(16).padStart(12, '0').uppercase()
		}

		private fun ByteArray.u8(i: Int) = this[i].toInt() and 0xff
		private fun ByteArray.s16(i: Int) = u8(i) or (this[i + 1].toInt() shl 8)
		private fun ByteArray.u16(i: Int) = u8(i) or (u8(i + 1) shl 8)
	}

	var type = -1
		private set
	var fromReceiver = false
		private set
	var battery = -1
		private set
	var voltage = -1
		private set
	var temperature = -1
		private set
	var board = -1
		private set
	var mcu = -1
		private set
	var imu = -1
		private set
	var magnetometer = -1
		private set
	var firmwareDate = -1
		private set
	var firmwareVersion = ""
		private set
	var status = -1
		private set
	var received = -1
		private set
	var lost = -1
		private set
	var windowsHit = 0
		private set
	var windowsMissed = 0
		private set
	var runtime = -1L
		private set
	var button = -1
		private set
	var timeout = 0
		private set
	var rssi = -1
		private set
	var rotation = Quaternion.IDENTITY
		private set
	var vector = Vector3.NULL
		private set
	var validPose = false
		private set
	val hasMotion get() = type == 1 || type == 2 || type == 4 || type == 7
	val packetLoss: Float? get() = if (received + lost > 0) lost.toFloat() / (received + lost) else null

	/** Negative values mean absent. Only the legacy slot byte is limited to 0..255. */
	fun decode(
		data: ByteArray,
		offset: Int,
		packetType: Int,
		wireless: Boolean,
		q: IntArray,
		a: IntArray,
		m: IntArray,
	): Boolean {
		if (!isTrackerReport(packetType, data, offset)) return false
		type = packetType
		fromReceiver = wireless
		battery = -1
		voltage = -1
		temperature = -1
		board = -1
		mcu = -1
		imu = -1
		magnetometer = -1
		firmwareDate = -1
		firmwareVersion = ""
		status = -1
		received = -1
		lost = -1
		windowsHit = 0
		windowsMissed = 0
		runtime = -1L
		button = -1
		timeout = 0
		rssi = -1
		rotation = Quaternion.IDENTITY
		vector = Vector3.NULL

		if (type == 0 || type == 2) {
			battery = data.u8(offset + 2)
			voltage = data.u8(offset + 3)
			temperature = data.u8(offset + 4)
		}
		if (type == 6 || type == 7) {
			button = data.u8(offset + 2)
			timeout = (data.u8(offset + 3) shl 8) or data.u8(offset + 4)
		}
		if (type == 0 || type == 2 || type == 3 || type == 6 || type == 7) rssi = data.u8(offset + 15)
		when (type) {
			0 -> {
				board = data.u8(offset + 5)
				mcu = data.u8(offset + 6)
				imu = data.u8(offset + 8)
				magnetometer = data.u8(offset + 9)
				firmwareDate = data.u16(offset + 10)
				firmwareVersion = "${data.u8(offset + 12)}.${data.u8(offset + 13)}.${data.u8(offset + 14)}"
			}
			1, 4 -> {
				// Signed little-endian Q15, x y z w on the wire.
				for (j in 0..3) q[j] = data.s16(offset + 2 + j * 2)
				val raw = Quaternion(q[3].toFloat(), q[0].toFloat(), q[1].toFloat(), q[2].toFloat())
				rotation = axesOffset.times(1f / 32768f).times(raw)
			}
			2, 7 -> {
				// Exponential map with 10/11/11 bits, as in the v21 SlimeVR decoder.
				val packed = data.u16(offset + 5) or (data.u16(offset + 7) shl 16)
				q[0] = packed and 1023
				q[1] = (packed ushr 10) and 2047
				q[2] = packed ushr 21
				val x = q[0] / 512f - 1f
				val y = q[1] / 1024f - 1f
				val z = q[2] / 1024f - 1f
				val d = x * x + y * y + z * z
				val invSqrtD = 1 / sqrt(d + 1e-6f)
				val angle = (PI.toFloat() / 2) * d * invSqrtD
				val k = sin(angle) * invSqrtD
				rotation = axesOffset.times(Quaternion(cos(angle), k * x, k * y, k * z))
			}
			3 -> {
				// Legacy status carries four independent unsigned bytes, even on newer firmware.
				status = data.u8(offset + 2)
				received = data.u8(offset + 4)
				lost = data.u8(offset + 5)
				if (wireless) {
					windowsHit = data.u8(offset + 6)
					windowsMissed = data.u8(offset + 7)
				}
			}
			5 -> {
				var value = 0L
				for (i in offset + 9 downTo offset + 2) value = (value shl 8) or data.u8(i).toLong()
				runtime = value
			}
		}
		if (hasMotion) {
			val values = if (type == 4) m else a
			val start = offset + if (type == 1 || type == 4) 10 else 9
			for (j in 0..2) values[j] = data.s16(start + j * 2)
			// Q10 gauss to milligauss, or Q7 local acceleration in m/s².
			val scale = if (type == 4) 1000f / 1024f else 1f / 128f
			vector = Vector3(values[0].toFloat(), values[1].toFloat(), values[2].toFloat()).times(scale)
		}
		validPose = hasPoseData(type, q)
		return true
	}
}
