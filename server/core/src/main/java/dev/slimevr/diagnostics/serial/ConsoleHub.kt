package dev.slimevr.diagnostics.serial

import java.util.UUID

data class ConsoleTarget(val port: String, val serial: String?, val arrival: String?)
data class ConsoleClient(
	val owner: UUID,
	val session: Long,
	val target: ConsoleTarget,
	val alive: () -> Boolean,
	val send: (String, String) -> Unit,
)

interface ConsoleWire : AutoCloseable {
	/** Non-blocking, bounded read. Null indicates that the physical connection has gone away. */
	fun read(): String?
	fun write(command: String): Boolean
}

class ConsoleOpenFailure(val state: String) : Exception(state)

/** Serial controls and exclusive operations share one lock, but enumeration and opening never hold it. */
class ConsoleHub(
	private val lock: Any,
	private val legacyBusy: (String) -> Boolean,
	private val connect: (ConsoleTarget) -> ConsoleWire,
) {
	private class Entry(val client: ConsoleClient) {
		var wire: ConsoleWire? = null
		fun release() {
			val previous = wire
			wire = null
			runCatching { previous?.close() }
		}
	}
	private val entries = mutableMapOf<String, Entry>()
	private val reserved = mutableSetOf<String>()

	fun busy(port: String): Boolean = synchronized(lock) { port in reserved || port in entries }

	private fun notify(entry: Entry, state: String, text: String = "") {
		val client = entry.client
		if (!client.alive() || runCatching { client.send(state, text) }.isFailure) {
			if (entries.remove(client.target.port, entry)) entry.release()
		}
	}

	private fun attach(entry: Entry) {
		val key = entry.client.target.port
		val result = runCatching { connect(entry.client.target) }
		synchronized(lock) {
			val wire = result.getOrNull()
			if (entries[key] !== entry || !entry.client.alive()) {
				entries.remove(key, entry)
				runCatching { wire?.close() }
				return
			}
			if (wire == null) {
				entries.remove(key)
				notify(entry, (result.exceptionOrNull() as? ConsoleOpenFailure)?.state ?: "failed")
			} else {
				entry.wire = wire
				notify(entry, "open")
			}
		}
	}

	fun control(client: ConsoleClient, action: String, command: String) {
		val port = client.target.port
		if (!client.alive()) return
		val start = synchronized(lock) {
			val current = entries[port]
			if (action == "open") {
				if (current != null || port in reserved || legacyBusy(port)) {
					client.send("busy", "")
					return
				}
				Entry(client).also { entries[port] = it }
			} else {
				if (current == null || current.client.owner != client.owner ||
					current.client.session != client.session || current.client.target != client.target
				) {
					client.send("closed", "")
					return
				}
				when (action) {
					"close" -> {
						entries.remove(port)
						current.release()
						notify(current, "closed")
					}
					"send" -> {
						val wire = current.wire
						when {
							wire == null -> notify(current, "blocked")
							command.isBlank() || command.length > 512 || command.any { it.isISOControl() } ->
								notify(current, "invalid")
							runCatching { wire.write(command) }.getOrDefault(false) ->
								notify(current, "data", "→ " + if (command.startsWith("SET WIFI", true)) "SET WIFI ***" else command)
							else -> drop(port, current)
						}
					}
				}
				return
			}
		}
		attach(start)
	}

	private fun drop(port: String, entry: Entry) {
		entries.remove(port)
		entry.release()
		notify(entry, "disconnected")
	}

	/** Claim all requested devices or none. A background scan must never interrupt an interactive console. */
	fun claim(ports: Set<String>, reason: String, borrow: Boolean = true): Boolean = synchronized(lock) {
		if (ports.any { key ->
				key in reserved || legacyBusy(key) || (key in entries && (!borrow || entries[key]?.wire == null))
			}
		) return false
		reserved.addAll(ports)
		for (key in ports) {
			val entry = entries[key] ?: continue
			entry.release()
			notify(entry, "suspended", reason)
		}
		true
	}

	fun finish(ports: Set<String>, dfu: Boolean = false) {
		val resume = synchronized(lock) {
			reserved.removeAll(ports)
			ports.mapNotNull { key ->
				val entry = entries[key] ?: return@mapNotNull null
				if (dfu || !entry.client.alive()) {
					entries.remove(key)
					notify(entry, "dfu")
					null
				} else entry
			}
		}
		resume.forEach(::attach)
	}

	fun poll() = synchronized(lock) {
		for ((port, entry) in entries.toMap()) {
			if (!entry.client.alive()) {
				drop(port, entry)
				continue
			}
			val wire = entry.wire ?: continue
			val text = runCatching { wire.read() }.getOrNull()
			if (text == null) drop(port, entry)
			else if (text.isNotEmpty()) notify(entry, "data", text)
		}
	}

	fun checkAttachments(present: Set<ConsoleTarget>) = synchronized(lock) {
		for ((port, entry) in entries.toMap()) {
			if (entry.wire != null && entry.client.target !in present) drop(port, entry)
		}
	}

	fun closeAll() = synchronized(lock) {
		entries.values.forEach { it.release() }
		entries.clear()
	}
}
