package dev.slimevr.diagnostics

import com.google.flatbuffers.FlatBufferBuilder
import dev.slimevr.diagnostics.wire.DiagnosticFrame
import dev.slimevr.diagnostics.wire.DiagnosticMessage
import dev.slimevr.protocol.GenericConnection
import java.nio.ByteBuffer

// This socket never participates in the SolarXR connection list or message dispatch.
object DiagnosticWire {
	const val PATH = "/slime-diagnostics/v1"
	const val HELLO = "slime-diagnostics/1"
	const val VERSION = 1
	private const val MAX_REQUEST_BYTES = 64 * 1024

	@JvmStatic
	fun isFrame(bytes: ByteBuffer): Boolean =
		bytes.remaining() >= 8 && DiagnosticFrame.DiagnosticFrameBufferHasIdentifier(bytes)

	fun request(bytes: ByteBuffer): DiagnosticFrame? {
		if (bytes.remaining() !in 12..MAX_REQUEST_BYTES) return null
		val buffer = bytes.slice()
		return try {
			if (!isFrame(buffer)) return null
			val frame = DiagnosticFrame.getRootAsDiagnosticFrame(buffer)
			if (frame.version() != VERSION) return null
			when (frame.messageType()) {
				DiagnosticMessage.SmolFirmwareReadRequest,
				DiagnosticMessage.SmolRfTestRequest,
				DiagnosticMessage.SmolRfTestStopRequest,
				DiagnosticMessage.SmolRfHistoryRequest,
				DiagnosticMessage.SmolPairRequest,
				DiagnosticMessage.SmolTrackerNameRequest,
				DiagnosticMessage.SmolConsoleRequest,
				DiagnosticMessage.SerialDevicesRequest,
				-> frame.takeIf { it.message(com.google.flatbuffers.Table()) != null }
				else -> null
			}
		} catch (_: IndexOutOfBoundsException) {
			null
		} catch (_: IllegalArgumentException) {
			null
		}
	}
}

internal fun GenericConnection.reply(builder: FlatBufferBuilder, type: Byte, offset: Int) {
	if (context.closed) return
	val frame = DiagnosticFrame.createDiagnosticFrame(builder, DiagnosticWire.VERSION, type, offset)
	DiagnosticFrame.finishDiagnosticFrameBuffer(builder, frame)
	send(builder.dataBuffer())
}
