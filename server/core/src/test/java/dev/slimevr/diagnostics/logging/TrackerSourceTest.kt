package dev.slimevr.diagnostics.logging

import io.github.axisangles.ktmath.Quaternion
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Simulate a host with different field names, wider IDs and no SlimeVR classes. */
class TrackerSourceTest {
	private class Sensor(val key: Long, var body: String, var dbm: Int) {
		val health = TrackerHealth { _, _ -> }

		fun sample(now: Long) = TrackerReading(
			id = key, status = SampleStatus.OK, trackerNum = 0, mode = "wireless",
			hardwareIdentifier = "not an identifier", sourceSerial = "1122334455667788",
			trackerPosition = body, signalStrength = dbm,
			window = health.take(true, now).also { it.hid = true },
		)

		fun loss() = TrackerReading(
			id = key, status = SampleStatus.TIMED_OUT, previous = SampleStatus.OK,
			trackerNum = 0, mode = "wireless", hardwareIdentifier = "", sourceSerial = "1122334455667788",
		)
	}

	@Test
	fun wideIdsDoNotMergePlacementsOrReceiverDropEvents() {
		val a = Sensor(17, "CHEST", -50)
		val b = Sensor(17 + (1L shl 32), "WAIST", -62)
		val events = mutableListOf<String>()
		val samples = mutableListOf<Map<String, Any>>()
		TrackerMonitor(
			{ _, event, rows ->
				events.add(event)
				if (event == "tracker.sample") samples.addAll(rows)
			},
			{ now -> listOf(a.sample(now), b.sample(now)) },
			{},
		).use { monitor ->
			val start = System.nanoTime()
			a.health.report(true, Quaternion.IDENTITY, windowsHit = 5)
			b.health.report()
			monitor.tick(start + 1_000_000_000)
			monitor.tick(start + 2_000_000_000)
			b.body = "LEFT_FOOT"
			monitor.tick(start + 3_000_000_000)
			monitor.enqueue("tracker.status", a.loss())
			monitor.enqueue("tracker.status", b.loss())
		}
		assertEquals(6, samples.size)
		assertEquals(listOf(a.key, b.key), samples.take(2).map { it["tracker_id"] })
		assertEquals(2, samples[0]["rx_reports"])
		assertEquals(1, samples[0]["rx_poses"])
		assertEquals(0, samples[0]["windows_missed"])
		assertFalse(samples[0].containsKey("stay_locked"))
		assertFalse(samples[1].containsKey("rx_reports"))
		assertEquals(0, samples[2]["rx_reports"])
		assertEquals(1, events.count { it == "tracker.placement" })
		assertEquals(1, events.count { it == "receiver.group_loss" })
	}

	@Test
	fun slowDiskCannotAlterSnapshotsOrStopSampling() {
		val sensor = Sensor(1, "CHEST", -50)
		val samples = mutableListOf<Map<String, Any>>()
		val started = CountDownLatch(1)
		val release = CountDownLatch(1)
		var timedOut = false
		var detached = 0
		val monitor = TrackerMonitor(
			{ _, event, rows ->
				if (event == "tracker.sample") {
					started.countDown()
					if (!release.await(5, TimeUnit.SECONDS)) timedOut = true
					samples.addAll(rows)
				}
			},
			{ now -> listOf(sensor.sample(now)) },
			{ detached++ },
		)
		monitor.use {
			val start = System.nanoTime()
			try {
				it.tick(start + 1_000_000_000)
				assertTrue(started.await(3, TimeUnit.SECONDS))
				sensor.dbm = -80
				it.tick(start + 2_000_000_000)
				sensor.dbm = -30
			} finally {
				release.countDown()
			}
		}
		monitor.close()
		monitor.tick(System.nanoTime() + 30_000_000_000)
		assertEquals(listOf(-50, -80), samples.map { it["rssi_dbm"] })
		assertEquals(1, detached)
		assertFalse(timedOut, "The producer blocked on the writer")
	}

	@Test
	fun missingOptionalHostFieldsDoNotInventTelemetry() {
		val reading = TrackerReading(
			id = 99, status = SampleStatus.BUSY, trackerNum = 7, mode = "udp",
			hardwareIdentifier = "a1:b2:c3:d4:e5:f6", sourceSerial = "invalid serial",
			firmwareVersion = "not a version", signalStrength = 0, temperature = Float.NaN,
		)
		assertEquals(
			mapOf<String, Any>(
				"hardwareId" to "A1B2C3D4E5F6", "sensor" to 7, "mode" to "udp",
				"position" to "UNASSIGNED", "status" to "BUSY",
			),
			reading.format(),
		)
	}
}
