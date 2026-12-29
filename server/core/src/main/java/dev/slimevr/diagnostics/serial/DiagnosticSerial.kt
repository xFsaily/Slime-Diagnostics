package dev.slimevr.diagnostics.serial

import dev.slimevr.diagnostics.wire.SmolMagnetometerResult
import dev.slimevr.diagnostics.wire.SmolPairStatus
import dev.slimevr.diagnostics.wire.SmolRfTestError

data class SmolFirmwareReadResult(
	val output: String? = null,
	val portBusy: Boolean = false,
	val dfuSent: Boolean = false,
	val magnetometerResult: Int = SmolMagnetometerResult.NONE,
)

data class SerialUsbInfo(
	val productName: String? = null,
	val serialSuffix: String? = null,
	val arrivedAt: String? = null,
	val driverProblem: Int = -1,
	val revision: String? = null,
	val driverService: String? = null,
	val serialNumber: String? = null,
	val windowsProperties: Map<String, String> = emptyMap(),
)

// A recognized HID device does not necessarily speak the Smol serial command set.
enum class PortKind {
	SERIAL, SMOL_TRACKER, SMOL_RECEIVER, OTHER_TRACKER, OTHER_RECEIVER;

	val isTracker get() = this == SMOL_TRACKER || this == OTHER_TRACKER
}

data class PortInfo(
	val systemPortName: String,
	val portLocation: String,
	val descriptivePortName: String,
	val vendorId: Int,
	val productId: Int,
	val kind: PortKind,
	val usbInfo: SerialUsbInfo? = null,
) {
	fun consoleTarget() = ConsoleTarget(systemPortName.uppercase(), usbInfo?.serialNumber?.uppercase(), usbInfo?.arrivedAt)
}

/** Optional host capability. A platform without it can still provide a read-only device list. */
interface DiagnosticSerialProvider {
	val diagnosticSerial: DiagnosticSerial
}

interface DiagnosticSerial {
	fun ports(): List<PortInfo>
	val consoles: ConsoleHub? get() = null

	fun readSmolFirmware(
		systemPort: String,
		autoSerial: String?,
		autoArrivedAt: String?,
		enterDfu: Boolean = false,
		freshInfo: Boolean = false,
		magnetometerEnabled: Boolean? = null,
	): SmolFirmwareReadResult = SmolFirmwareReadResult()

	fun pairSmolTracker(
		tracker: SmolPairDevice,
		receiver: SmolPairDevice,
		requestId: Long,
		onStage: SmolPairProgress,
	): SmolPairResult = SmolPairResult(SmolPairStatus.UNSUPPORTED)

	fun runSmolRfTest(
		boardA: SmolRfBoard,
		boardB: SmolRfBoard,
		mode: SmolRfMode,
		debug: SmolRfDebugLog,
		isStopped: () -> Boolean,
		onUpdate: (SmolRfUpdate) -> Unit,
	): SmolRfResult? = throw SmolRfFailure(SmolRfTestError.TEST_FAILED)
}
