package dev.slimevr.diagnostics.serial

import dev.slimevr.diagnostics.wire.SmolPairStatus

internal class SmolTargetedPairing(private val firmware: SmolFirmwareReader) {
	fun run(tracker: SerialLink, receiver: SerialLink, requestId: Long, onStage: SmolPairProgress): SmolPairResult {
		if (!firmware.open(tracker)) return SmolPairResult(SmolPairStatus.PORT_BUSY)
		try {
			if (!firmware.open(receiver)) return SmolPairResult(SmolPairStatus.PORT_BUSY)
			try {
				return SmolPairing.pair(
					{ command, timeout -> firmware.query(tracker, command, timeout) },
					{ command, timeout -> firmware.query(receiver, command, timeout) },
					requestId,
					onStage,
				)
			} finally {
				receiver.closePort()
			}
		} finally {
			tracker.closePort()
		}
	}
}
