package dev.slimevr.diagnostics

import dev.slimevr.diagnostics.serial.*
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Byte-level simulator. The service still runs the production command, parser and timeout paths. */
internal class VirtualSerialClock : SerialClock {
	var ms = 0L
	override fun nanoTime() = TimeUnit.MILLISECONDS.toNanos(ms)
	override fun sleep(ms: Long) {
		require(ms > 0)
		this.ms += ms
		check(this.ms < 300_000) { "Simulator exceeded five minutes" }
	}
}

internal class SimulatedPort(
	name: String,
	serial: String,
	kind: PortKind = PortKind.SMOL_TRACKER,
) : SerialLink {
	override var info = PortInfo(
		name, "slot-$name", name, 0x1209, if (kind == PortKind.SMOL_RECEIVER) 0x7690 else 0x7692, kind,
		SerialUsbInfo(serialNumber = serial, arrivedAt = "first"),
	)
	var reply: (String) -> String = { "RF Channel: 84" }
	val commands = mutableListOf<String>()
	val events = mutableListOf<String>()
	var occupied = false
	var shortenedWrite = false
	var opens = 0
	private val input = ArrayDeque<Byte>()
	override var isOpen = false
		private set

	fun listen(service: DiagnosticSerialService) {
		val client = ConsoleClient(UUID.randomUUID(), 1L, info.consoleTarget(), { true }) { state, _ -> events.add(state) }
		service.consoles.control(client, "open", "")
	}

	override fun openConsole(): ConsoleWire {
		if (!openPort()) throw ConsoleOpenFailure("occupied")
		return object : ConsoleWire {
			override fun write(command: String) = true
			override fun read() = if (isOpen) "" else null
			override fun close() { closePort() }
		}
	}

	override fun openPort(): Boolean {
		check(!isOpen)
		if (occupied) return false
		opens++
		isOpen = true
		return true
	}

	override fun setDTR() = isOpen
	override fun setRTS() = isOpen
	override fun flushIOBuffers() = input.clear()
	override fun writeBytes(bytes: ByteArray): Int {
		check(isOpen)
		val command = bytes.decodeToString().trimEnd()
		commands.add(command)
		if (shortenedWrite) return bytes.size - 1
		val output = reply(command)
		if (output.isNotEmpty()) input.addAll((output + "\r\n").encodeToByteArray().toList())
		return bytes.size
	}

	override fun bytesAvailable() = if (isOpen) input.size else -1
	override fun readBytes(buffer: ByteArray, count: Int): Int {
		// Split replies across reads, including RF READY and RESULT on the same link.
		val length = minOf(19, input.size, count)
		repeat(length) { buffer[it] = input.removeFirst() }
		return length
	}

	override fun closePort(): Boolean {
		check(isOpen)
		isOpen = false
		input.clear()
		return true
	}
}
