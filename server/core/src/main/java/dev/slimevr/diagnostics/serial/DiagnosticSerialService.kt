package dev.slimevr.diagnostics.serial

import dev.slimevr.diagnostics.logging.TestDebugLog
import dev.slimevr.diagnostics.wire.SmolMagnetometerResult
import dev.slimevr.diagnostics.wire.SmolPairStage
import dev.slimevr.diagnostics.wire.SmolPairStatus
import dev.slimevr.diagnostics.wire.SmolRfTestError

/**
 * All exclusive diagnostics share the host's serial lock. Reserve every required port
 * before starting I/O and release them together, even on timeout or cancellation.
 */
class DiagnosticSerialService(
	private val lock: Any,
	legacyBusy: (String) -> Boolean,
	private val scan: () -> List<SerialLink>,
	private val unlisted: (String) -> SerialLink? = { null },
	clock: SerialClock = SerialClock.SystemClock,
) : DiagnosticSerial {
	@Volatile
	var onVerifiedSlot: ((String, Int, String) -> Unit)? = null
	private val firmware = SmolFirmwareReader(clock)
	private val pairing = SmolTargetedPairing(firmware)
	private val rf = SmolRfRunner(clock)
	private val automaticFirmwareReads = mutableMapOf<ConsoleTarget, SmolFirmwareReadResult>()

	override fun ports() = scan().map { it.info }

	override val consoles = ConsoleHub(lock, legacyBusy) { target ->
		val match = scan().firstOrNull { it.info.consoleTarget() == target } ?: throw ConsoleOpenFailure("changed")
		match.openConsole()
	}

	private data class DebugDevice(val port: String, val product: Int, val serial: String?, val arrival: String?)
	private var debugDevices = emptySet<DebugDevice>()

	/** Called by the host's device watcher. Do not start a second polling loop or open any ports. */
	fun onScan(snapshot: List<PortInfo>) {
		val present = snapshot.map { it.consoleTarget() }.toSet()
		consoles.checkAttachments(present)
		val current = snapshot.filter { it.kind != PortKind.SERIAL }.map {
			DebugDevice(it.systemPortName, it.productId, it.usbInfo?.serialNumber, it.usbInfo?.arrivedAt)
		}.toSet()
		fun report(event: String, device: DebugDevice) = TestDebugLog.record(
			event, "port" to device.port, "serial" to device.serial, "product" to device.product,
		)
		(debugDevices - current).forEach { report("usb.removed", it) }
		(current - debugDevices).forEach { report("usb.detected", it) }
		debugDevices = current
		synchronized(lock) { automaticFirmwareReads.keys.retainAll(present) }
	}

	override fun readSmolFirmware(
		systemPort: String,
		autoSerial: String?,
		autoArrivedAt: String?,
		enterDfu: Boolean,
		freshInfo: Boolean,
		magnetometerEnabled: Boolean?,
	): SmolFirmwareReadResult {
		if (magnetometerEnabled != null && (autoSerial.isNullOrBlank() || enterDfu || freshInfo)) {
			return SmolFirmwareReadResult()
		}
		if ((enterDfu || freshInfo) && autoSerial.isNullOrBlank()) return SmolFirmwareReadResult()
		val key = systemPort.uppercase()
		val automatic = autoSerial != null && !enterDfu && !freshInfo && magnetometerEnabled == null
		val detected = scan().firstOrNull { it.info.systemPortName.equals(key, ignoreCase = true) }
		val attachment = detected?.info?.consoleTarget()?.takeIf { it.serial != null }
		if (autoSerial != null && attachment != ConsoleTarget(key, autoSerial.uppercase(), autoArrivedAt)) {
			return SmolFirmwareReadResult()
		}
		// Unlisted devices are eligible only for an explicit, unbound manual info request.
		val port = detected ?: unlisted(key) ?: return SmolFirmwareReadResult()
		val receiver = port.info.kind == PortKind.SMOL_RECEIVER
		if (magnetometerEnabled != null && receiver) return SmolFirmwareReadResult()
		if (!receiver && port.info.kind != PortKind.SMOL_TRACKER) return SmolFirmwareReadResult()
		synchronized(lock) {
			if (automatic && attachment != null) {
				automaticFirmwareReads[attachment]?.let { return it }
			}
			if (!consoles.claim(setOf(key), if (enterDfu) "flash" else "firmware", borrow = !automatic)) {
				return SmolFirmwareReadResult(portBusy = true)
			}
		}
		var result = SmolFirmwareReadResult()
		try {
			result = when {
				enterDfu -> firmware.enterDfu(port)
				magnetometerEnabled != null -> firmware.setMagnetometer(port, magnetometerEnabled)
				else -> firmware.read(port, receiver, automatic || freshInfo)
			}
			return result
		} finally {
			synchronized(lock) {
				if (enterDfu && result.dfuSent) {
					automaticFirmwareReads.keys.removeIf { it.port == key }
				} else if (attachment != null && result.output != null) {
					automaticFirmwareReads[attachment] = result.copy(magnetometerResult = SmolMagnetometerResult.NONE)
				} else if (magnetometerEnabled != null && !result.portBusy) {
					// A reboot or timeout can interrupt the readback after the setting was saved.
					automaticFirmwareReads.remove(attachment)
				}
			}
			consoles.finish(setOf(key), dfu = enterDfu && result.dfuSent)
		}
	}

	override fun pairSmolTracker(
		tracker: SmolPairDevice,
		receiver: SmolPairDevice,
		requestId: Long,
		onStage: SmolPairProgress,
	): SmolPairResult {
		if (tracker.port.equals(receiver.port, ignoreCase = true)) return SmolPairResult(SmolPairStatus.INVALID_SELECTION)
		val keys = setOf(tracker.port.uppercase(), receiver.port.uppercase())
		val (trackerPort, receiverPort) = run {
			val ports = scan()
			fun find(device: SmolPairDevice, kind: PortKind) = ports.firstOrNull {
				it.info.systemPortName.equals(device.port, ignoreCase = true) &&
					it.info.usbInfo?.serialNumber.equals(device.serial, ignoreCase = true) &&
					it.info.kind == kind
			}

			val trackerPort = find(tracker, PortKind.SMOL_TRACKER)
			val receiverPort = find(receiver, PortKind.SMOL_RECEIVER)
			if (trackerPort == null || receiverPort == null) return SmolPairResult(SmolPairStatus.DEVICE_CHANGED)
			if (!consoles.claim(keys, "pair")) return SmolPairResult(SmolPairStatus.PORT_BUSY)
			trackerPort to receiverPort
		}
		try {
			fun verifySlot(result: SmolPairResult) {
				val slot = result.trackerSlot ?: return
				val address = result.trackerAddress ?: return
				onVerifiedSlot?.invoke(receiver.serial, slot, address)
			}
			val result = pairing.run(trackerPort, receiverPort, requestId) { stage, details ->
				if (stage == SmolPairStage.WRITING) verifySlot(details)
				onStage(stage, details)
			}
			// Existing pairings skip WRITING but still need a fresh HID mapping.
			if (result.status == SmolPairStatus.SUCCESS) verifySlot(result)
			return result
		} finally {
			synchronized(lock) {
				// Pairing can change both cached firmware readouts.
				automaticFirmwareReads.keys.removeIf { it.port in keys }
			}
			consoles.finish(keys)
		}
	}

	override fun runSmolRfTest(
		boardA: SmolRfBoard,
		boardB: SmolRfBoard,
		mode: SmolRfMode,
		debug: SmolRfDebugLog,
		isStopped: () -> Boolean,
		onUpdate: (SmolRfUpdate) -> Unit,
	): SmolRfResult? {
		if (boardA.port.equals(boardB.port, ignoreCase = true)) {
			throw SmolRfFailure(SmolRfTestError.INVALID_SELECTION)
		}
		val available = scan()
		val ports = listOf(boardA, boardB).map { board ->
			available.firstOrNull {
				it.info.systemPortName.equals(board.port, ignoreCase = true) &&
					it.info.kind.isTracker &&
					(board.serial.isNullOrBlank() || board.serial.equals(it.info.usbInfo?.serialNumber, ignoreCase = true))
			} ?: throw SmolRfFailure(SmolRfTestError.DEVICE_MISSING, board.port)
		}
		val keys = ports.map { it.info.systemPortName.uppercase() }.toSet()
		if (!consoles.claim(keys, "rf")) {
			throw SmolRfFailure(SmolRfTestError.PORT_BUSY, keys.firstOrNull { consoles.busy(it) } ?: boardA.port)
		}
		try {
			return rf.run(ports[0], ports[1], boardA, boardB, mode, debug, isStopped, onUpdate)
		} finally {
			consoles.finish(keys)
		}
	}
}
