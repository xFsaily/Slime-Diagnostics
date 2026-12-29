package dev.slimevr.diagnostics.serial

import dev.slimevr.diagnostics.hid.WirelessObservation
import dev.slimevr.diagnostics.logging.TestDebugLog
import dev.slimevr.diagnostics.wire.SmolPairStage
import dev.slimevr.diagnostics.wire.SmolPairStatus
import java.util.Locale

data class SmolPairDevice(val port: String, val serial: String)

typealias SmolPairProgress = (stage: Int, details: SmolPairResult) -> Unit

data class SmolPairResult(
	val status: Int,
	val trackerInfo: String? = null,
	val receiverAddress: String? = null,
	val trackerChannel: Int? = null,
	val receiverChannel: Int? = null,
	val trackerAddress: String? = null,
	val trackerSlot: Int? = null,
	val receiverInfo: String? = null,
	val pairedPeers: Int? = null,
	val observation: WirelessObservation? = null,
)

object SmolPairing {
	private val address = Regex("[0-9a-f]{12}", RegexOption.IGNORE_CASE)
	private val storedDevices = Regex("^Stored devices:\\s*$", RegexOption.IGNORE_CASE)
	private val pairCode = Regex("\\bPair the device with\\s+([0-9a-f]{16})\\b", RegexOption.IGNORE_CASE)
	private val receiverAdd = Regex("(?im)^\\s*add\\s+<")
	private val trackerChannel = Regex("(?im)^\\s*channel[ \\t]+<([^>\\r\\n]+)>")
	private val channelRange = Regex("""(\d+)\s*-\s*(\d+)""")
	private val receiverCapacityError = Regex("maximum tracker slots|receiver (?:is )?full", RegexOption.IGNORE_CASE)
	private const val CLASSIC_RECEIVER_SLOTS = 24

	private val modernSet = Regex("(?im)^\\s*set[ \\t]+<address>[ \\t]+<(?:tracker[ _-]?)?id>(?=\\s|$)")
	private val classicSet = Regex("(?im)^\\s*set[ \\t]+<address>(?![ \\t]*[<\\[])(?=\\s|$)")
	private val registration = Regex("""(?:Added device on id (\d+) with address ([0-9a-f]{12})|Device ([0-9a-f]{12}) is already stored with id (\d+))\b""", RegexOption.IGNORE_CASE)
	private val rejected = Regex("invalid (?:number|address|id|argument)|incorrect checksum|unknown command|no slots|failed to (?:add|save|write)|error:", RegexOption.IGNORE_CASE)

	// The receiver prints slots in order. Dropping a malformed row shifts every later slot.
	private data class StoredDevices(val raw: String, val addresses: List<String>) {
		fun slotOf(id: String) = addresses.indexOf(id).takeIf { it >= 0 }
		fun matchesUpdate(old: StoredDevices, slot: Int): Boolean =
			addresses.size in old.addresses.size..(old.addresses.size + 1) &&
				old.addresses.indices.all { i ->
					addresses[i] == old.addresses[i] || (i == slot && old.addresses[i] == "000000000000")
				}
	}

	private fun parseList(raw: String): StoredDevices? {
		val lines = raw.lineSequence().map(String::trim).toList()
		val header = lines.indexOfFirst(storedDevices::matches)
		if (header == -1) return null
		val slots = lines.drop(header + 1).filterNot { it.isBlank() || it.startsWith("[") || it.startsWith("<") }
		if (slots.any { !address.matches(it) }) return null
		val ids = slots.map { it.uppercase(Locale.ROOT) }
		val used = ids.filterNot { it == "000000000000" }
		if (used.distinct().size != used.size) return null
		return StoredDevices(raw, ids)
	}

	private data class Radio(val rf: Int?, val mhz: Int?) {
		val channel get() = rf ?: mhz?.minus(2400)
	}

	fun hasRadioInfo(info: String): Boolean =
		field(info, "Device address")?.matches(address) == true && radio(info).channel != null

	private fun radio(info: String): Radio {
		val rf = field(info, "RF Channel")?.substringBefore(' ')?.toIntOrNull()?.takeIf { it in 0..100 }
		val mhz = field(info, "Channel frequency")?.removeSuffix("MHZ")?.trim()?.toIntOrNull()?.takeIf { it in 2400..2500 }
		return Radio(rf, mhz)
	}

	// Legacy esb_set_pair expects Zephyr crc8_ccitt(0x07, DEVICEADDR little-endian, 6).
	internal fun legacyCode(tracker: String, receiver: String, slot: Int): String {
		var crc = 7
		for (byte in tracker.chunked(2).asReversed()) {
			crc = crc xor byte.toInt(16)
			repeat(8) {
				crc = ((crc shl 1) xor if (crc and 0x80 != 0) 7 else 0) and 0xff
			}
		}
		return receiver.lowercase(Locale.ROOT) + "%02x%02x".format(Locale.ROOT, slot, if (crc == 0) 8 else crc)
	}

	fun pair(
		tracker: (String, Long) -> String,
		receiver: (String, Long) -> String,
		requestId: Long? = null,
		onStage: SmolPairProgress,
	): SmolPairResult {
		// Only derived values, never serial text, addresses or the arguments of set/add.
		fun trace(command: String, result: String, vararg data: Pair<String, Any?>) {
			if (requestId != null) TestDebugLog.record("pair.step", "request_id" to requestId, "command" to command, "result" to result, *data)
		}
		val trackerInfo = tracker("info", 2500)
		if (trackerInfo.isBlank()) {
			trace("info", "tracker_silent")
			return SmolPairResult(SmolPairStatus.TRACKER_NO_REPLY)
		}
		val receiverInfo = receiver("info", 2500)
		if (receiverInfo.isBlank()) {
			trace("info", "receiver_silent")
			return SmolPairResult(SmolPairStatus.RECEIVER_NO_REPLY, trackerInfo)
		}
		val trackerAddress = field(trackerInfo, "Device address")?.takeIf(address::matches)
		val receiverAddress = field(receiverInfo, "Device address")?.takeIf(address::matches)
		val existingReceiver = field(trackerInfo, "Receiver address")
		val tx = radio(trackerInfo)
		val rx = radio(receiverInfo)
		var details = SmolPairResult(
			SmolPairStatus.IN_PROGRESS,
			trackerInfo = trackerInfo,
			receiverAddress = receiverAddress,
			trackerChannel = tx.channel,
			receiverChannel = rx.channel,
			trackerAddress = trackerAddress,
			receiverInfo = receiverInfo,
		)
		fun failed(status: Int, reason: String): SmolPairResult {
			trace("check", reason)
			return details.copy(status = status)
		}
		trace("info", "read", "trackerChannel" to tx.channel, "receiverChannel" to rx.channel,
			"trackerMHz" to tx.mhz, "receiverMHz" to rx.mhz, "slot" to field(trackerInfo, "Tracker ID")?.toIntOrNull(),
			"sameReceiver" to (existingReceiver == receiverAddress))
		if (trackerAddress == null || receiverAddress == null || existingReceiver == null ||
			trackerAddress == "000000000000" || receiverAddress == "000000000000" || trackerAddress == receiverAddress
		) return failed(SmolPairStatus.UNSUPPORTED, "invalid_identity")
		onStage(SmolPairStage.CHECKING_CHANNEL, details)
		val trackerHelp = tracker("help", 2500)
		if (trackerHelp.isBlank()) return failed(SmolPairStatus.TRACKER_NO_REPLY, "tracker_help_missing")
		val receiverHelp = receiver("help", 2000)
		val modern = modernSet.containsMatchIn(trackerHelp)
		val classic = classicSet.containsMatchIn(trackerHelp)
		val canAdd = receiverAdd.containsMatchIn(receiverHelp)
		trace("help", if (modern) "address_id" else if (classic) "code" else "unknown",
			"canAdd" to canAdd, "canTune" to trackerChannel.containsMatchIn(trackerHelp))
		// Channel frequency can reflect discovery or a dynamically selected channel.
		// Only two explicit fixed RF settings justify writing a persistent channel.
		val changeChannel = rx.rf != null && tx.rf != null && rx.rf != tx.rf
		if (changeChannel && !canSetChannel(trackerHelp, rx.rf)) {
			return failed(SmolPairStatus.CHANNEL_UNSUPPORTED, "unsupported_channel")
		}
		fun readList(stage: String): StoredDevices? {
			val list = parseList(receiver("list", 1500))
			trace("list", if (list == null) "invalid" else stage, "count" to list?.addresses?.size, "slot" to list?.slotOf(trackerAddress))
			if (list != null) details = details.copy(receiverInfo = receiverInfo + "\n\n> list\n" + list.raw)
			return list
		}
		val before = readList("before") ?: return failed(SmolPairStatus.UNSUPPORTED, "list_unavailable")
		val existingSlot = before.slotOf(trackerAddress)
		val alreadyPaired = existingSlot != null && existingReceiver == receiverAddress &&
			field(trackerInfo, "Tracker ID")?.toIntOrNull() == existingSlot
		var saved = before
		val slot = if (alreadyPaired) {
			existingSlot
		} else {
			if (modern == classic || !canAdd) {
				return failed(if (receiverHelp.isBlank()) SmolPairStatus.RECEIVER_NO_REPLY else SmolPairStatus.UNSUPPORTED, "unsupported_commands")
			}
			if (existingSlot == null && before.addresses.size >= CLASSIC_RECEIVER_SLOTS && !receiverHelp.contains("pair [count]")) {
				return failed(SmolPairStatus.RECEIVER_FULL, "capacity_limit")
			}
			onStage(SmolPairStage.REGISTERING, details)
			val reply = receiver("add ${trackerAddress.lowercase(Locale.ROOT)}", 2500)
			val code = pairCode.find(reply)?.groupValues?.get(1)?.lowercase(Locale.ROOT)
			val entry = registration.find(reply)?.groupValues
			val reported = entry?.let { it[1].ifEmpty { it[4] }.toIntOrNull() }
			val full = receiverCapacityError.containsMatchIn(reply)
			val bad = rejected.containsMatchIn(reply)
			trace("add", when {
				full -> "full"
				bad -> "rejected"
				code != null -> "code"
				entry != null -> "registered"
				reply.isBlank() -> "silent"
				else -> "unrecognized"
			}, "slot" to reported)
			if (full) return failed(SmolPairStatus.RECEIVER_FULL, "full")
			if (bad) return failed(SmolPairStatus.RECEIVER_REJECTED, "add_rejected")
			if (code != null && !code.startsWith(receiverAddress, ignoreCase = true) ||
				code == null && reply.contains("Pair the device with", ignoreCase = true)
			) return failed(SmolPairStatus.RECEIVER_REJECTED, "invalid_code")
			if (entry != null && !entry[2].ifEmpty { entry[3] }.equals(trackerAddress, ignoreCase = true)) {
				return failed(SmolPairStatus.RECEIVER_REJECTED, "different_tracker")
			}
			saved = readList("after") ?: return failed(SmolPairStatus.RECEIVER_REJECTED, "list_unavailable")
			val assigned = saved.slotOf(trackerAddress)
				?: return failed(SmolPairStatus.RECEIVER_REJECTED, "missing_tracker")
			if (assigned > 200 || !saved.matchesUpdate(before, assigned) ||
				(code != null && code.substring(12, 14).toInt(16) != assigned) ||
				(reported != null && reported != assigned)
			) return failed(SmolPairStatus.RECEIVER_REJECTED, "slot_conflict")
			// A missing classic code alone is not evidence of a new receiver.
			if (code == null && rx.mhz == null && entry == null) {
				return failed(SmolPairStatus.RECEIVER_REJECTED, "missing_code")
			}
			if (code == null) {
				val confirm = receiver("info", 2500)
				if (confirm.isBlank()) return failed(SmolPairStatus.RECEIVER_NO_REPLY, "receiver_silent")
				if (field(confirm, "Device address") != receiverAddress) return failed(SmolPairStatus.DEVICE_CHANGED, "receiver_changed")
			}
			val argument = if (modern) {
				receiverAddress.lowercase(Locale.ROOT).padStart(16, '0') + " " + assigned
			} else {
				code ?: legacyCode(trackerAddress, receiverAddress, assigned)
			}
			details = details.copy(trackerSlot = assigned)
			onStage(SmolPairStage.WRITING, details)
			val response = tracker("set $argument", 2000)
			trace("set", when {
				rejected.containsMatchIn(response) -> "rejected"
				response.isBlank() -> "silent"
				else -> "replied"
			}, "slot" to assigned, "mode" to if (modern) "address_id" else if (code == null) "derived_code" else "code")
			if (rejected.containsMatchIn(response)) return failed(SmolPairStatus.TRACKER_UNCONFIRMED, "set_rejected")
			assigned
		}

		if (changeChannel) {
			onStage(SmolPairStage.SYNCING_CHANNEL, details)
			val reply = tracker("channel ${rx.rf}", 2000)
			trace("channel", if (rejected.containsMatchIn(reply)) "rejected" else "sent", "receiverChannel" to rx.rf)
		}
		onStage(SmolPairStage.VERIFYING, details)
		val currentReceiver = receiver("info", 2500)
		if (currentReceiver.isBlank()) return details.copy(status = SmolPairStatus.RECEIVER_NO_REPLY)
		if (field(currentReceiver, "Device address") != receiverAddress) {
			return details.copy(status = SmolPairStatus.DEVICE_CHANGED)
		}
		val currentRadio = radio(currentReceiver)
		val currentChannel = currentRadio.channel
		var result = details.copy(
			status = SmolPairStatus.TRACKER_UNCONFIRMED,
			receiverChannel = currentChannel,
			trackerChannel = null,
			receiverInfo = currentReceiver + "\n\n> list\n" + saved.raw,
			pairedPeers = saved.addresses.distinct().count { it != trackerAddress && it != "000000000000" },
		)
		repeat(3) {
			val info = tracker("info", 2500)
			val address = field(info, "Device address")
			if (address == null) {
				trace("verify", "no_tracker_identity")
				return@repeat
			}
			if (address != trackerAddress) return details.copy(status = SmolPairStatus.DEVICE_CHANGED)
			val currentTracker = radio(info)
			val reported = currentTracker.channel
			val savedPair = field(info, "Receiver address") == receiverAddress &&
				field(info, "Tracker ID")?.toIntOrNull() == slot
			val status = when {
				!savedPair -> SmolPairStatus.TRACKER_UNCONFIRMED
				currentTracker.rf != null && currentRadio.rf != null && reported != currentChannel -> SmolPairStatus.CHANNEL_MISMATCH
				else -> SmolPairStatus.SUCCESS // Serial readback only, including legacy firmware without RF Channel.
			}
			trace("verify", if (savedPair) "saved" else "unconfirmed", "slot" to field(info, "Tracker ID")?.toIntOrNull(),
				"sameReceiver" to (field(info, "Receiver address") == receiverAddress), "trackerChannel" to reported,
				"receiverChannel" to currentChannel, "trackerMHz" to currentTracker.mhz, "receiverMHz" to currentRadio.mhz)
			result = result.copy(status = status, trackerInfo = info, trackerChannel = reported, trackerSlot = slot)
			if (status == SmolPairStatus.SUCCESS && (!changeChannel || reported != null)) return result
		}
		return result
	}

	private fun canSetChannel(help: String, target: Int): Boolean {
		val argument = trackerChannel.find(help)?.groupValues?.get(1) ?: return false
		val range = channelRange.matchEntire(argument.trim()) ?: return true
		val min = range.groupValues[1].toIntOrNull() ?: return false
		val max = range.groupValues[2].toIntOrNull() ?: return false
		return target in min..max
	}

	private fun field(info: String, label: String): String? = info.lineSequence()
		.map(String::trim)
		.firstOrNull { it.substringBefore(':').trim().equals(label, ignoreCase = true) }
		?.substringAfter(':', "")?.trim()?.takeIf(String::isNotEmpty)?.uppercase(Locale.ROOT)
}
