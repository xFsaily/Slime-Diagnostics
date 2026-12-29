package dev.slimevr.serial

import dev.slimevr.diagnostics.serial.*
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ConsoleHubTest {
	private class Wire : ConsoleWire {
		val writes = mutableListOf<String>()
		var data: String? = ""
		var closed = false
		override fun write(command: String): Boolean = !closed && writes.add(command)
		override fun read() = data.also { data = "" }
		override fun close() { closed = true }
	}

	private val owner = UUID.randomUUID()
	private val live = mutableSetOf<String>()
	private val wires = mutableMapOf<String, Wire>()
	private val events = mutableMapOf<String, MutableList<String>>()
	private val legacy = mutableSetOf<String>()
	private val external = mutableSetOf<String>()
	private val replaced = mutableSetOf<String>()
	private val hub = ConsoleHub(Any(), legacy::contains) { d ->
		if (d.port in external) throw ConsoleOpenFailure("occupied")
		if (d.port in replaced) throw ConsoleOpenFailure("changed")
		check(wires[d.port]?.closed != false)
		Wire().also { wires[d.port] = it }
	}

	private fun open(port: String, session: Long = 1L): ConsoleClient {
		live.add(port)
		val client = ConsoleClient(owner, session, ConsoleTarget(port, "id-$port", "1"), { port in live }) { state, data ->
			events.getOrPut(port) { mutableListOf() }.add("$state:$data")
		}
		hub.control(client, "open", "")
		return client
	}

	@Test fun separateTrafficCloseAndDisconnect() {
		val a = open("COM5")
		val b = open("COM27")
		hub.control(a, "send", "info")
		hub.control(b, "send", "list")
		val wa = wires.getValue("COM5")
		val wb = wires.getValue("COM27")
		assertEquals(listOf("info"), wa.writes)
		assertEquals(listOf("list"), wb.writes)
		wa.data = "IMU"
		wb.data = "roster"
		hub.poll()
		assertEquals("data:IMU", events["COM5"]!!.last())
		assertEquals("data:roster", events["COM27"]!!.last())
		wa.data = null
		hub.poll()
		assertTrue(wa.closed && !wb.closed)
		hub.control(b, "close", "")
		assertTrue(wb.closed && !hub.busy("COM27"))
	}

	@Test fun pairAndRfBorrowOnlySelectedPortsThenRecover() {
		val a = open("COM5")
		val b = open("COM27")
		val third = open("COM23")
		val selected = setOf("COM5", "COM27")
		for (reason in listOf("pair", "rf")) {
			val original = wires.toMap()
			assertTrue(hub.claim(selected, reason))
			assertTrue(original.getValue("COM5").closed && original.getValue("COM27").closed)
			assertFalse(hub.claim(setOf("COM5", "COM23"), "pair"))
			assertFalse(original.getValue("COM23").closed)
			hub.control(a, "send", "reboot")
			assertEquals("blocked:", events["COM5"]!!.last())
			hub.control(third, "send", "uptime")
			hub.finish(selected)
			for (d in listOf(a,b)) {
				val port = d.target.port
				assertTrue(wires[port] !== original[port])
				assertTrue(wires[port]!!.writes.isEmpty())
				hub.control(d, "send", "info")
				assertEquals(listOf("info"), wires[port]!!.writes)
			}
		}
		assertEquals(listOf("uptime","uptime"), wires["COM23"]!!.writes)
	}

	@Test fun automaticReadDoesNotStealManualReadReturnsAndDfuDoesNotReopen() {
		open("COM5")
		val keys = setOf("COM5")
		assertFalse(hub.claim(keys, "firmware", false))
		assertFalse(wires["COM5"]!!.closed)
		assertTrue(hub.claim(keys, "firmware"))
		assertTrue(wires["COM5"]!!.closed)
		hub.finish(keys)
		assertFalse(wires["COM5"]!!.closed)
		assertTrue(hub.claim(keys, "flash"))
		hub.finish(keys, dfu = true)
		assertTrue(wires["COM5"]!!.closed)
		assertFalse(hub.busy("COM5"))
		assertEquals("dfu:", events["COM5"]!!.last())
	}

	@Test fun portReuseOldMessagesAndOtherWindowsCannotControlANewSession() {
		val old = open("COM5")
		hub.checkAttachments(setOf(old.target.copy(serial = "other")))
		val now = open("COM5", 2)
		val foreign = now.copy(owner = UUID.randomUUID(), send = { _, _ -> })
		for (client in listOf(old, foreign, now.copy(target = now.target.copy(arrival = "0")))) {
			hub.control(client, "send", "dfu")
			hub.control(client, "close", "")
		}
		hub.control(now, "send", "info\nreboot")
		assertTrue(wires["COM5"]!!.writes.isEmpty())
		assertFalse(wires["COM5"]!!.closed)
		live.clear()
		hub.poll()
		assertTrue(wires["COM5"]!!.closed)
	}

	@Test fun closeWhileSuspendedAndReplacementDuringBorrowNeverResume() {
		val a = open("COM5")
		open("COM27")
		val keys = setOf("COM5", "COM27")
		assertTrue(hub.claim(keys, "rf"))
		hub.control(a, "close", "")
		replaced.add("COM27")
		hub.finish(keys)
		assertEquals("changed:", events["COM27"]!!.last())
		assertFalse(keys.any(hub::busy))
		assertTrue(wires.values.all { it.closed })
	}

	@Test fun busyAndExternallyOccupiedPortsLeaveIndependentPeerIntact() {
		legacy.add("COM27")
		external.add("COM23")
		open("COM5")
		open("COM27")
		open("COM23")
		assertEquals("busy:", events["COM27"]!!.last())
		assertEquals("occupied:", events["COM23"]!!.last())
		assertFalse(hub.claim(setOf("COM5","COM27"), "pair"))
		assertFalse(wires["COM5"]!!.closed)
		assertFalse(hub.busy("COM23"))
	}

	@Test fun concurrentOpeningIsExclusiveAndDoesNotBlockAnotherPort() {
		val ready = CountDownLatch(1)
		val stop = CountDownLatch(1)
		val states = mutableListOf<String>()
		val client = ConsoleClient(owner, 1, ConsoleTarget("COM1", null, null), { true }) { state, _ -> states.add(state) }
		val test = ConsoleHub(Any(), {false}) {
			ready.countDown()
			check(stop.await(3,TimeUnit.SECONDS))
			Wire()
		}
		val opener = thread { test.control(client, "open", "") }
		try {
			assertTrue(ready.await(2,TimeUnit.SECONDS))
			test.control(client.copy(session = 2), "open", "")
			assertFalse(test.claim(setOf("COM1"), "rf"))
			assertTrue(test.claim(setOf("COM2"), "firmware"))
		} finally {
			stop.countDown()
			opener.join()
		}
		assertEquals(listOf("busy","open"), states)
		test.closeAll()
	}
}
