package dev.slimevr.diagnostics.hid

/** The slot belongs to a physical input. Tracker identity and user settings follow the address. */
interface HidBinding {
	val hardwareIdentifier: String
	val sourceSerial: String?
	val viaReceiver: Boolean?
	val hidId: Int
	val slotActive: Boolean
	val hasTrackers: Boolean
	val published: Boolean get() = slotActive && hasTrackers
	val connectionMode: String get() = when (viaReceiver) {
		true -> "wireless"
		false -> "usb"
		null -> "hid"
	}

	fun bindSlot(slot: Int)
	fun releaseSlot()
}

/** The host supplies its public device ID. No v21 byte mask belongs in routing or transport. */
internal data class SourceInfo(val id: Long, val hardwareId: String, val serial: String?, val slot: Int) {
	init {
		require(id in 0L..0xffff_ffffL && slot in 0..0xffff)
	}
}

internal fun HidBinding.sourceInfo(id: Long): SourceInfo? =
	if (published) SourceInfo(id, hardwareIdentifier, sourceSerial, hidId) else null

object HidSlots {
	private val validAddress = Regex("[0-9a-fA-F]{12}")
	fun valid(address: String) = address != "000000000000" && validAddress.matches(address)

	/** Ordinary frames carry only the slot. Never create or reactivate a device on this path. */
	fun <T : HidBinding> find(devices: List<T>, slots: List<Int>, slot: Int): T? = synchronized(devices) {
		for (i in slots.indices) {
			val device = devices[slots[i]]
			if (device.hidId == slot && device.slotActive) return@synchronized device
		}
		null
	}

	fun <T : HidBinding> register(
		devices: MutableList<T>,
		slots: MutableList<Int>,
		serial: String?,
		viaReceiver: Boolean?,
		slot: Int,
		address: String,
		create: (Int, String?, String, Boolean?) -> T,
		added: (T) -> Unit,
	): T? = synchronized(devices) {
		if (!valid(address)) return@synchronized null
		val current = find(devices, slots, slot)
		if (current != null && current.hardwareIdentifier.equals(address, true)) return@synchronized current

		val key = address.uppercase()
		invalidate(devices, slots, slot, key)
		// An anonymous USB attachment cannot prove that it is a returning source.
		if (!serial.isNullOrBlank()) {
			val previous = devices.indexOfFirst {
				!it.slotActive && it.sourceSerial.equals(serial, true) &&
					it.viaReceiver == viaReceiver && it.hardwareIdentifier == key
			}
			if (previous >= 0) {
				val device = devices[previous]
				device.bindSlot(slot)
				slots.add(previous)
				return@synchronized device
			}
		}

		val device = create(slot, serial, key, viaReceiver)
		devices.add(device)
		slots.add(devices.lastIndex)
		added(device)
		device
	}

	/** Serial readback can invalidate an old association, but cannot establish a new HID route. */
	fun invalidate(devices: List<HidBinding>, slots: MutableList<Int>, slot: Int, address: String) = synchronized(devices) {
		if (!valid(address)) return@synchronized
		slots.removeAll { index ->
			val device = devices[index]
			val conflict = (device.hidId == slot) != device.hardwareIdentifier.equals(address, true)
			if (conflict) device.releaseSlot()
			conflict
		}
	}

	fun disconnect(devices: List<HidBinding>, slots: MutableList<Int>) = synchronized(devices) {
		for (index in slots) devices[index].releaseSlot()
		slots.clear()
	}
}
