package dev.slimevr.diagnostics

import com.fasterxml.jackson.databind.ObjectMapper
import dev.slimevr.diagnostics.logging.DeepRecording
import dev.slimevr.tracking.trackers.Device
import dev.slimevr.tracking.trackers.DeviceOrigin
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerStatus
import io.github.axisangles.ktmath.Quaternion
import io.github.axisangles.ktmath.Vector3
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SlimeTrackerMonitorTest {
	private val udp = object : Device(DeviceOrigin.UDP) {
		override val hardwareIdentifier = "11:22:33:44:55:66"
	}
	private val tracker = Tracker(udp, 42, "private name", trackerPosition = null, trackerNum = 3, hasRotation = true)
		.apply { status = TrackerStatus.OK }

	@Test
	fun mapsEveryHostStatusWithoutChangingItsSamplingRule() {
		for (state in TrackerStatus.entries) {
			assertEquals(state.name, state.sampleStatus().name)
			assertEquals(state.sendData, state.sampleStatus().sendData)
		}
	}

	@Test
	fun udpObservationDoesNotMutateMotionOrReattachAfterShutdown() {
		val rows = mutableListOf<Map<String, Any>>()
		val observer = SlimeTrackerMonitor({ _, event, batch ->
			if (event == "tracker.sample") rows.addAll(batch)
		}) { listOf(tracker) }
		val q = Quaternion(0.5f, -0.5f, 0.5f, -0.5f)
		val accel = Vector3(-1f, 2f, 3f)
		val mag = Vector3(30f, 40f, 0f)
		observer.use {
			it.onTrackerStatusChanged(tracker, TrackerStatus.DISCONNECTED, TrackerStatus.OK)
			tracker.setRotation(q)
			tracker.setAcceleration(accel)
			tracker.setMagVector(mag)
			tracker.signalStrength = -67
			it.tick(System.nanoTime() + 1_000_000_000L)
		}
		assertEquals(q, tracker.getRawRotation())
		assertEquals(accel, tracker.getAcceleration())
		assertEquals(mag, tracker.getMagVector())
		val row = rows.single()
		assertEquals(1, row["pose_count"])
		assertEquals(-1.0, row["accel_x_ms2"])
		assertEquals(50, row["mag_mg"])
		assertEquals(-67, row["rssi_min_dbm"])
		assertFalse("hid_reports" in row)
		assertFalse(row.toString().contains("private name"))
		assertNull(tracker.diagnosticHealth)
		observer.onTrackerStatusChanged(tracker, TrackerStatus.OK, TrackerStatus.TIMED_OUT)
		assertNull(tracker.diagnosticHealth)
	}

	@Test
	fun deepUdpCaptureWorksWithDailyLoggingDisabled(@TempDir directory: Path) {
		val json = ObjectMapper()
		val state = directory.resolve("deep-state.json")
		Files.writeString(directory.resolve("tracker-monitor-enabled.txt"), "false")
		val daily = mutableListOf<String>()
		SlimeTrackerMonitor({ _, event, _ -> daily.add(event) }) { listOf(tracker) }.use { observer ->
			observer.configure(directory)
			val origin = System.nanoTime()
			fun tick(second: Long) = observer.tick(origin + TimeUnit.SECONDS.toNanos(second))
			fun await(condition: () -> Boolean) {
				val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
				while (!condition() && System.nanoTime() < deadline) Thread.sleep(5)
				assertTrue(condition())
			}
			tick(1)
			await { Files.isRegularFile(state) }
			assertNull(DeepRecording.active)
			val command = mapOf(
				"instance" to json.readTree(Files.readString(state))["instance"].asText(),
				"time" to System.currentTimeMillis(), "id" to "test", "action" to "start",
			)
			Files.writeString(directory.resolve("deep-request.json"), json.writeValueAsString(command))
			tick(2)
			await { DeepRecording.active != null }
			assertNotNull(DeepRecording.active)
			tracker.setRotation(Quaternion.IDENTITY)
			tracker.setAcceleration(Vector3(1f, 2f, 3f))
			tracker.setMagVector(Vector3(4f, 5f, 6f))
			tick(3)
			assertNull(tracker.diagnosticHealth)
		}
		assertTrue(daily.isEmpty())
		assertNull(DeepRecording.active)
		val status = json.readTree(Files.readString(state))
		assertTrue(status["closed"].asBoolean())
		val capture = directory.resolve("deep-debug").resolve(status["file"].asText())
		val rows = GZIPInputStream(Files.newInputStream(capture)).bufferedReader().use {
			it.readLines().map { line -> json.readTree(line) }
		}
		assertEquals(listOf("pose_udp", "accel_udp", "mag_udp"), rows.mapNotNull { it.get("type")?.asText() })
		assertEquals(3, rows[1]["sensor"].asInt())
		assertEquals(udp.hardwareIdentifier, rows[1]["hardwareId"].asText())
		assertEquals(listOf(1f, 0f, 0f, 0f), rows[1]["values"].map { it.floatValue() })
		assertEquals(1, rows.last()["frames"].asInt())
		assertEquals(0, rows.last()["dropped"].asInt())
	}
}
