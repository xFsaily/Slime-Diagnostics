package dev.slimevr.diagnostics

import dev.slimevr.diagnostics.hid.LegacyHidReport
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt
import kotlin.test.*

class LegacyHidReportTest {
	private val report = LegacyHidReport()
	private val q = IntArray(4)
	private val a = IntArray(3)
	private val m = IntArray(3)

	private fun decode(type: Int, wireless: Boolean = true, fill: ByteBuffer.() -> Unit) {
		val bytes = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN)
		bytes.put(0, type.toByte())
		bytes.fill()
		assertTrue(report.decode(bytes.array(), 0, type, wireless, q, a, m))
	}

	@Test
	fun fullAndCompressedMotionPreserveAxesUnitsAndScratchIsolation() {
		decode(1) {
			putShort(8, 32767)
			putShort(10, -128)
			putShort(12, 64)
			putShort(14, 256)
		}
		assertTrue(report.validPose)
		val half = sqrt(0.5f)
		assertEquals(half * 32767f / 32768f, report.rotation.w, 0.00001f)
		assertEquals(-report.rotation.w, report.rotation.x, 0.00001f)
		assertEquals(-1f, report.vector.x)
		assertEquals(0.5f, report.vector.y)
		assertEquals(2f, report.vector.z)
		assertEquals(-1, report.rssi)
		decode(7) { put(15, 53) }
		assertFalse(report.validPose)
		assertEquals(53, report.rssi)
		assertEquals(32767, q[3])
		decode(2) {
			putInt(5, (1024 shl 21) or (1024 shl 10) or 512)
			putShort(9, -64)
		}
		assertTrue(report.validPose)
		assertEquals(half, report.rotation.w, 0.00001f)
		assertEquals(-half, report.rotation.x, 0.00001f)
		assertEquals(-0.5f, report.vector.x)
		decode(4) {
			putShort(8, -32768)
			putShort(10, -1024)
			putShort(12, 512)
			putShort(14, 256)
		}
		assertEquals(-half, report.rotation.w, 0.00001f)
		assertEquals(-1000f, report.vector.x)
		assertEquals(500f, report.vector.y)
		assertEquals(250f, report.vector.z)
	}

	@Test
	fun countersTimeoutAndRuntimeUseTheirOwnByteOrdersAndDoNotLeak() {
		decode(3) {
			put(4, 255.toByte())
			put(5, 85)
			put(6, 240.toByte())
			put(7, 19)
		}
		assertEquals(0.25f, report.packetLoss)
		assertEquals(240, report.windowsHit)
		assertEquals(19, report.windowsMissed)
		decode(3, false) { put(6, 10) }
		assertNull(report.packetLoss)
		assertEquals(0, report.windowsHit)
		assertEquals(0, report.windowsMissed)
		decode(5) { putLong(2, 0x123456789ABCDEFL) }
		assertEquals(0x123456789ABCDEFL, report.runtime)
		assertEquals(-1, report.received)
		decode(6) { put(2, 2); put(3, 0x12); put(4, 0x34) }
		assertEquals(2, report.button)
		assertEquals(0x1234, report.timeout)
		assertEquals(-1L, report.runtime)
		assertFalse(report.hasMotion)
	}

	@Test
	fun invalidOffsetsAndUnsupportedPacketTypesAreRejectedBeforeDecoding() {
		for (offset in listOf(Int.MIN_VALUE, -1, 1, 16, Int.MAX_VALUE)) {
			assertFalse(report.decode(ByteArray(16), offset, 1, true, q, a, m))
		}
		for (type in listOf(-1, 0, 8, 248, 251, 255)) {
			assertFalse(report.decode(ByteArray(16), 0, type, true, q, a, m))
		}
	}
}
