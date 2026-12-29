package dev.slimevr.diagnostics.hid

/**
 * One physical HID attachment. Each keeps its own slot list, even with no serial or
 * identical serials. A detached reader is never reused. The report is borrowed only
 * for the duration of consume and must not be retained by asynchronous listeners.
 */
class HidInput<T : HidBinding>(
	private val devices: MutableList<T>,
	private val serial: String?,
	private val fromReceiver: Boolean,
	private val create: (Int, String?, String, Boolean?) -> T,
	private val added: (T) -> Unit,
	private val consume: (T, LegacyHidReport) -> Unit,
	private val capture: (ByteArray) -> Unit = {},
) : AutoCloseable {
	private val slots = mutableListOf<Int>()
	private val report = LegacyHidReport()
	private val q = IntArray(4)
	private val a = IntArray(3)
	private val m = IntArray(3)
	private var closed = false

	@Synchronized
	fun verifiedSlot(receiver: String, slot: Int, address: String) {
		if (closed || !fromReceiver || receiver.isBlank() || !receiver.equals(serial, true)) return
		HidSlots.invalidate(devices, slots, slot, address)
	}

	@Synchronized
	fun receive(data: ByteArray): Boolean {
		if (closed || data.isEmpty()) return false
		capture(data)
		if (data.size % LegacyHidReport.SIZE != 0) return false
		var offset = 0
		while (offset < data.size) {
			val type = data[offset].toInt() and 255
			val slot = data[offset + 1].toInt() and 255
			if (type == LegacyHidReport.REGISTRATION) {
				val address = LegacyHidReport.address(data, offset)
				val bound = HidSlots.register(devices, slots, serial, fromReceiver, slot, address, create, added)
				if (fromReceiver && bound != null) WirelessPoseMonitor.onRegistration(serial, bound.hardwareIdentifier, slot)
			} else {
				val device = HidSlots.find(devices, slots, slot)
				if (device != null && report.decode(data, offset, type, fromReceiver, q, a, m)) consume(device, report)
			}
			offset += LegacyHidReport.SIZE
		}
		return true
	}

	@Synchronized
	override fun close() {
		closed = true
		HidSlots.disconnect(devices, slots)
	}
}
