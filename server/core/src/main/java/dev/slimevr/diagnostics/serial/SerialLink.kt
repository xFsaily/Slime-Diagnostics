package dev.slimevr.diagnostics.serial

/** An enumerated endpoint. Only openConsole or openPort may acquire the underlying device. */
interface SerialLink {
	val info: PortInfo
	fun openConsole(): ConsoleWire
	/** Open at 115200 baud with non-blocking reads. */
	fun openPort(): Boolean
	val isOpen: Boolean
	fun setDTR(): Boolean
	fun setRTS(): Boolean
	fun flushIOBuffers()
	fun writeBytes(bytes: ByteArray): Int
	fun bytesAvailable(): Int
	fun readBytes(buffer: ByteArray, count: Int): Int
	fun closePort(): Boolean
}

interface SerialClock {
	fun nanoTime(): Long
	fun sleep(ms: Long)

	object SystemClock : SerialClock {
		override fun nanoTime() = System.nanoTime()
		override fun sleep(ms: Long) = Thread.sleep(ms)
	}
}
