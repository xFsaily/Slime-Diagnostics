package dev.slimevr.serial

import dev.slimevr.diagnostics.SlimeTrackerMonitor
import dev.slimevr.diagnostics.reading
import dev.slimevr.diagnostics.take
import dev.slimevr.diagnostics.logging.*
import com.fasterxml.jackson.databind.ObjectMapper
import dev.slimevr.config.DriftCompensationConfig
import dev.slimevr.config.FiltersConfig
import dev.slimevr.math.Angle
import dev.slimevr.tracking.trackers.Device
import dev.slimevr.tracking.trackers.DeviceOrigin
import dev.slimevr.tracking.trackers.Tracker
import dev.slimevr.tracking.trackers.TrackerStatus
import dev.slimevr.tracking.trackers.hid.HIDDevice
import dev.slimevr.tracking.trackers.hid.HIDCommon
import dev.slimevr.tracking.trackers.udp.IMUType
import dev.slimevr.tracking.trackers.TrackerPosition
import io.github.axisangles.ktmath.Quaternion
import io.github.axisangles.ktmath.Vector3
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.LocalDate
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class TrackerMonitorTest {
	private val receiver = HIDDevice(0, "1122334455667788").apply {
		hardwareIdentifier = "AABBCCDDEEFF"
		viaReceiver = true
	}
	private val tracker = Tracker(receiver, 10, "secret", trackerPosition = null, trackerNum = 0, hasRotation = true).apply {
		status = TrackerStatus.OK
		imuType = IMUType.LSM6DSV
		signalStrength = -52
		packetsReceived = 218
		packetsLost = 1
		packetLoss = 1f / 219
		temperature = 32.5f
		batteryLevel = 82f
		batteryVoltage = 3.92f
	}

	@Test
	fun samplesOnlyActivePhysicalTrackersEverySecond() {
		val records = mutableListOf<Map<String, Any>>()
		val computed = Tracker(receiver, 11, "computed", trackerPosition = null, isComputed = true)
		val virtual = Tracker(Device(DeviceOrigin.STEAMVR), 12, "virtual", trackerPosition = null)
		computed.status = TrackerStatus.OK
		virtual.status = TrackerStatus.OK
		val monitor = SlimeTrackerMonitor({ _, event, rows -> if (event == "tracker.sample") records.addAll(rows) }) { listOf(tracker, computed, virtual) }
		val start = System.nanoTime()
		monitor.use {
			fun tick(ms: Long) = it.tick(start + TimeUnit.MILLISECONDS.toNanos(ms))
			tick(500)
			tick(1000)
			tracker.signalStrength = -71
			tick(1500)
			tick(2000)
			tracker.status = TrackerStatus.TIMED_OUT
			tick(3000)
			tracker.status = TrackerStatus.DISCONNECTED
			tick(4000)
			tracker.status = TrackerStatus.OK
			tick(300000) // no catch-up burst after suspend
			tick(300100)
		}
		assertEquals(listOf(-52, -71, -71), records.map { it["rssi_dbm"] })
		val sample = records.first()
		assertEquals("AABBCCDDEEFF", sample["hardwareId"])
		assertEquals("1122334455667788", sample["serial"])
		assertEquals("wireless", sample["mode"])
		assertEquals("LSM6DSV", sample["imu"])
		assertEquals(0.46, sample["loss_pct"])
		assertEquals(82, sample["battery_pct"])
		assertEquals(3.92f, sample["voltage_v"])
		assertEquals(32.5f, sample["temperature_c"])
		assertTrue(sample.containsKey("tps"))
		assertFalse(sample.toString().contains("secret"))
	}

	@Test
	fun shortDropRetainsLastKnownValuesAndDoesNotReplayThemAsFreshOnReconnect() {
		val events = mutableListOf<Pair<String, Map<String, Any>>>()
		SlimeTrackerMonitor({ _, event, rows -> events.add(event to rows.single()) }) { listOf(tracker) }.use {
			it.onTrackerStatusChanged(tracker, TrackerStatus.OK, TrackerStatus.TIMED_OUT)
			tracker.signalStrength = -25
			it.onTrackerStatusChanged(tracker, TrackerStatus.TIMED_OUT, TrackerStatus.OK)
			it.onTrackerStatusChanged(tracker, TrackerStatus.OK, TrackerStatus.OK)
		}
		assertEquals(listOf("tracker.status", "tracker.status"), events.map { it.first })
		assertEquals("TIMED_OUT", events.first().second["status"])
		assertEquals(-52, events.first().second["rssi_dbm"])
		assertEquals("TIMED_OUT", events.last().second["previous"])
		assertFalse(events.last().second.containsKey("rssi_dbm"))
	}

	@Test
	fun indexTracksChangesAndKeepsCompactRowsIndependentOfNames(@TempDir directory: Path) {
		val json = ObjectMapper()
		val log = TrackerSampleLog(directory, json)
		val time = Instant.parse("2026-12-15T23:59:50Z")
		val rows = mutableListOf<Map<String, Any>>()
		receiver.firmwareVersion = "0.3.0"
		receiver.firmwareDate = "2026-12-01"
		SlimeTrackerMonitor({ _, event, batch -> if (event == "tracker.sample") rows.addAll(batch) }) { listOf(tracker) }.use {
			val start = System.nanoTime()
			it.tick(start + TimeUnit.SECONDS.toNanos(1))
			tracker.signalStrength = -62
			it.tick(start + TimeUnit.SECONDS.toNanos(2))
			receiver.firmwareVersion = "0.3.1"
			it.tick(start + TimeUnit.SECONDS.toNanos(3))
		}
		assertEquals(3, rows.size)
		rows.forEachIndexed { i, row -> log.append(time.plusSeconds(i.toLong()), listOf(row)) }
		val dir = directory.toFile()
		val info = dir.listFiles()!!.single { it.name.startsWith("tracker-devices-") }.readLines().map { json.readTree(it) }
		assertEquals(listOf("0.3.0", "0.3.1"), info.map { it["version"].asText() })
		assertEquals("2026-12-01", info[0]["firmware_date"].asText())
		assertEquals("NOT_SUPPORTED", info[0]["mag"].asText())
		val samples = dir.listFiles()!!.single { it.name.startsWith("trackers-") }.readLines()
		assertTrue(samples.all { it.length < 145 && !it.contains("AABB") && !it.contains("null") })
		val data = samples.map { json.readTree(it) }
		fun metric(record: com.fasterxml.jackson.databind.JsonNode, bit: Int): com.fasterxml.jackson.databind.JsonNode? {
			val mask = record[3].asText().toLong(36)
			if (mask and (1L shl bit) == 0L) return null
			return record[4 + (mask and ((1L shl bit) - 1)).countOneBits()]
		}
		assertEquals(listOf(1, 1, 2), data.map { it[1].asInt() })
		assertEquals(-62, metric(data[1], 1)?.asInt())
		assertEquals(0.46, metric(data[1], 4)?.asDouble())
		assertEquals(0, metric(data.first(), 10)?.asInt())
		assertEquals(1, metric(data.first(), 18)?.asInt())
		log.append(time.plusSeconds(11), listOf(rows.last() + mapOf("calibrated" to false)))
		val next = dir.listFiles()!!.single { it.name.startsWith("trackers-2026-12-16") }
		val values = json.readTree(next.readText())
		assertEquals(1, values[1].asInt())
		assertEquals(null, metric(values, 8))
		assertEquals(false, metric(values, 9)?.booleanValue())
		TrackerSampleLog(directory, json).append(time.plusSeconds(11), listOf(rows.first()))
		assertEquals(3, dir.listFiles()!!.count { it.name.startsWith("tracker-devices-") })
	}

	@Test
	fun samplingRestartsWithNewProfileAfterClearingActiveFiles(@TempDir directory: Path) {
		val mapper = ObjectMapper()
		val log = TrackerSampleLog(directory, mapper)
		val now = Instant.parse("2026-12-15T12:30:00Z")
		val row = mapOf("hardwareId" to "AABBCCDDEEFF", "status" to "OK", "rssi_dbm" to -55)
		fun batch(second: Long) = log.append(now.plusSeconds(second), listOf(row))
		fun sampleFile() = directory.toFile().listFiles()!!.single { it.name.startsWith("trackers-") }.toPath()
		fun deviceFile(file: Path) = file.resolveSibling(file.fileName.toString().replaceFirst("trackers-", "tracker-devices-"))
		batch(0)
		val old = sampleFile()
		Files.delete(old)
		// Clearing removes samples first. Resume in a new session if the next
		// sample falls between removing the samples and removing their index.
		batch(1)
		Files.delete(deviceFile(old))
		val next = sampleFile()
		assertTrue(old != next)
		assertEquals("AABBCCDDEEFF", mapper.readTree(Files.readString(deviceFile(next)))["hardwareId"].asText())
		Files.delete(next)
		Files.delete(deviceFile(next))
		batch(2)
		val last = sampleFile()
		assertEquals(1, mapper.readTree(Files.readString(last))[1].asInt())
		assertEquals(1, mapper.readTree(Files.readString(deviceFile(last)))["profile"].asInt())
	}

	@Test
	fun retentionAppliesOnlyToExpiredTrackerSamplesAndProfiles(@TempDir directory: Path) {
		val today = LocalDate.parse("2026-12-15")
		val retention = TrackerLogRetention(directory)
		val setting = directory.resolve("tracker-retention-days.txt")
		fun add(name: String): Path = Files.writeString(directory.resolve(name), "data")
		val expired = add("trackers-2026-12-08_1796688000000_14.jsonl")
		val profile = add("tracker-devices-2026-12-08_1796688000000_14.jsonl")
		val oldFormat = add("trackers-2026-12-08.jsonl")
		val stillValid = add("trackers-2026-12-09.jsonl")
		val current = add("trackers-2026-12-15_1797292800000_11.jsonl")
		val unaffected = listOf(
			"server-2026-10-01.jsonl", "app-2026-10-01.jsonl", "rf-test-2026-10-01.jsonl",
			"trackers-2026-02-30.jsonl", "trackers-2026-10-01.jsonl.bak", "tracker-devices-2026-11-11.jsonl",
		).map(::add)
		val archive = Files.createDirectory(directory.resolve("archive"))
		val historical = Files.writeString(archive.resolve("trackers-2026-01-01.jsonl"), "data")
		retention.applyIfChanged(today)
		assertTrue(listOf(expired, profile, oldFormat).all { Files.notExists(it) })
		assertTrue(Files.exists(stillValid))
		Files.writeString(setting, "30")
		val extended = add("trackers-2026-11-21.jsonl")
		retention.applyIfChanged(today)
		assertTrue(Files.exists(extended))
		Files.writeString(setting, "0")
		retention.applyIfChanged(today)
		assertTrue(Files.exists(extended))
		Files.writeString(setting, "1")
		retention.applyIfChanged(today)
		assertTrue(Files.notExists(stillValid) && Files.notExists(extended))
		assertTrue(Files.exists(current))
		retention.applyIfChanged(today.plusDays(1))
		assertTrue(Files.notExists(current))
		assertTrue((unaffected + listOf(historical, setting)).all { Files.exists(it) })
	}

	@Test
	fun poseWindowDistinguishesStallsFromStationaryFrames() {
		val events = mutableListOf<String>()
		val health = TrackerHealth { name, _ -> events.add(name) }
		fun sample(ms: Long) = mutableMapOf<String, Any>().also { row ->
			health.take(tracker, ms * 1_000_000).format(row) { name, _ -> events.add(name) }
		}
		health.pose(Quaternion.IDENTITY, 0)
		health.pose(Quaternion(-1f, 0f, 0f, 0f), 10_000_000)
		health.signal(-41)
		health.signal(-82)
		health.acceleration(Vector3(1f, 0f, 0f))
		health.acceleration(Vector3(1f, 3f, 4f))
		health.magnetic(Vector3(30f, 40f, 0f))
		health.report()
		val first = sample(20)
		assertEquals(2, first["pose_count"])
		assertEquals(10L, first["pose_age_ms"])
		assertEquals(10.0, first["max_gap_ms"])
		assertEquals(0.0, first["rotation_delta_deg"])
		assertEquals(5.0, first["accel_delta_ms2"])
		assertEquals(50, first["mag_mg"])
		assertEquals(-82, first["rssi_min_dbm"])
		assertEquals(-41, first["rssi_max_dbm"])
		assertTrue(events.isEmpty())
		health.report()
		val stale = sample(2010)
		assertEquals(1, stale["hid_reports"])
		assertEquals(0, stale["pose_count"])
		assertFalse(stale.containsKey("rot_x_deg"))
		assertFalse(stale.containsKey("mag_mg"))
		assertFalse(stale.containsKey("rssi_min_dbm"))
		sample(3010)
		health.pose(Quaternion.IDENTITY, 3020_000_000)
		health.pose(Quaternion(0f, 1f, 0f, 0f), 3025_000_000)
		val next = sample(3040)
		assertEquals(180.0, next["rotation_delta_deg"])
		assertEquals(3010.0, next["max_gap_ms"])
		assertEquals(listOf("tracker.pose_stalled", "tracker.pose_recovered", "tracker.pose_jump"), events)
	}

	@Test
	fun receiverTotalsAreCountedOnceAndShortLossIsRecorded() {
		val peer = Tracker(receiver, 12, "peer", trackerPosition = null, trackerNum = 1, hasRotation = true)
		peer.status = TrackerStatus.OK
		val events = mutableListOf<String>()
		val batch = mutableListOf<Map<String, Any>>()
		SlimeTrackerMonitor({ _, event, rows ->
			if (event == "tracker.sample") batch.addAll(rows) else events.add(event)
		}) { listOf(tracker, peer) }.use { monitor ->
			val start = System.nanoTime()
			for (t in listOf(tracker, peer)) {
				monitor.onTrackerStatusChanged(t, TrackerStatus.DISCONNECTED, TrackerStatus.OK)
				t.diagnosticHealth!!.report()
				t.diagnosticHealth!!.pose(Quaternion.IDENTITY)
			}
			tracker.diagnosticHealth!!.report()
			tracker.batteryRemainingRuntime = 500_000_000L
			monitor.tick(start + 1_000_000_000L)
			tracker.trackerPosition = TrackerPosition.CHEST
			tracker.hasCompletedRestCalibration = true
			tracker.resetsHandler.clearMounting()
			monitor.tick(start + 3_000_000_000L)
			monitor.onTrackerStatusChanged(tracker, TrackerStatus.OK, TrackerStatus.TIMED_OUT)
			monitor.onTrackerStatusChanged(peer, TrackerStatus.OK, TrackerStatus.DISCONNECTED)
		}
		assertEquals(3, batch[0]["rx_reports"])
		assertEquals(2, batch[0]["rx_poses"])
		assertEquals(500L, batch[0]["battery_remaining_s"])
		assertFalse(batch[1].containsKey("rx_poses"))
		assertEquals("CHEST", batch[2]["position"])
		assertTrue(events.containsAll(listOf("tracker.calibration", "tracker.reset", "tracker.placement", "receiver.group_loss", "monitor.missed")))
	}

	@Test
	fun capturesOnlyFreshWirelessWindowsAndPreservesZeroMisses() {
		val health = TrackerHealth { _, _ -> }
		tracker.diagnosticHealth = health
		receiver.trackers[0] = tracker
		fun status(hit: Int, missed: Int, wireless: Boolean = true) {
			val bytes = ByteArray(32)
			bytes[18] = 1
			bytes[22] = hit.toByte()
			bytes[23] = missed.toByte()
			HIDCommon.processPacket(bytes, 16, 3, receiver, IntArray(4), IntArray(3), IntArray(3), {}, wireless)
		}
		fun sample() = mutableMapOf<String, Any>().also { health.take(tracker, System.nanoTime()).format(it) { _, _ -> } }
		status(0, 0)
		status(10, 2, false)
		assertFalse(sample().containsKey("windows_hit"))
		status(4, 3)
		status(255, 0)
		val active = sample()
		assertEquals(255, active["windows_hit"])
		assertEquals(0, active["windows_missed"])
		assertFalse(sample().containsKey("windows_hit"))
		status(0, 7)
		assertEquals(7, sample()["windows_missed"])
	}

	@Test
	fun capturesSignedStayAlignedAndFilterAngleOnlyWithFreshPose() {
		val health = TrackerHealth { _, _ -> }
		fun sample() = mutableMapOf<String, Any>().also { health.take(tracker, System.nanoTime()).format(it) { _, _ -> } }
		tracker.stayAligned.yawCorrection = Angle.ofDeg(-12.3f)
		health.pose(Quaternion.IDENTITY)
		val unfiltered = sample()
		assertEquals(-12.3, unfiltered["yaw_correction_deg"])
		assertFalse(unfiltered.containsKey("filter_delta_deg"))
		tracker.filteringHandler.readFilteringConfig(FiltersConfig().apply { type = "smoothing" }, Quaternion.IDENTITY)
		tracker.filteringHandler.dataTick(Quaternion.rotationAroundYAxis(Math.toRadians(30.0).toFloat()))
		tracker.filteringHandler.update()
		health.pose(Quaternion.IDENTITY)
		val filtered = sample()
		assertEquals(30.0, filtered["filter_delta_deg"])
		val stale = sample()
		assertFalse(stale.containsKey("yaw_correction_deg"))
		assertFalse(stale.containsKey("filter_delta_deg"))
	}

	@Test
	fun hidHeartbeatAndPaddingNeverCountAsNewPoses() {
		val health = TrackerHealth { _, _ -> }
		tracker.diagnosticHealth = health
		receiver.trackers[0] = tracker
		fun report(type: Int, fill: ByteArray.() -> Unit) {
			val bytes = ByteArray(16).apply(fill)
			HIDCommon.processPacket(bytes, 0, type, receiver, IntArray(4), IntArray(3), IntArray(3), {}, true)
		}
		fun sample() = mutableMapOf<String, Any>().also { health.take(tracker, System.nanoTime()).format(it) { _, _ -> } }
		report(3) { this[2] = 1; this[15] = 60 }
		report(2) { this[15] = 40 }
		val empty = sample()
		assertEquals(2, empty["hid_reports"])
		assertEquals(0, empty["pose_count"])
		assertFalse(empty.containsKey("pose_age_ms"))
		report(1) { this[9] = 127 }
		report(4) { this[9] = 127; this[11] = 1 }
		report(7) { this[6] = 2; this[15] = 53 }
		val active = sample()
		assertEquals(3, active["pose_count"])
		assertEquals(250, active["mag_mg"])
		assertEquals(-53, active["rssi_min_dbm"])
	}

	@Test
	fun repeatedReschedulesAreBoundedAndTheLatestDeadlineStillWins() {
		val events = mutableListOf<String>()
		val health = TrackerHealth { name, _ -> events.add(name) }
		repeat(7576) { i -> health.schedule(i * 100L + (if (i % 2 == 0) 2000 else 60000), i * 100L) }
		assertEquals(13, events.count { it == "tracker.sleep_requested" })
		health.status(SampleStatus.TIMED_OUT, 762000)
		assertEquals(0, events.count { it == "tracker.sleep_due" })
		health.status(SampleStatus.TIMED_OUT, 820000)
		health.status(SampleStatus.OK, 820100)
		assertEquals(listOf("tracker.sleep_due", "tracker.wake"), events.takeLast(2))
	}

	@Test
	fun sleepHintsAreDistinguishedFromAnUnexplainedTimeout() {
		val events = mutableListOf<String>()
		val health = TrackerHealth { name, _ -> events.add(name) }
		health.schedule(5000, 1000)
		health.schedule(5020, 1100)
		health.schedule(Long.MAX_VALUE, 1200)
		health.status(SampleStatus.TIMED_OUT, 2000)
		health.status(SampleStatus.OK, 3000)
		health.schedule(7000, 4000)
		health.status(SampleStatus.TIMED_OUT, 7100)
		health.status(SampleStatus.OK, 8000)
		assertEquals(listOf("tracker.sleep_requested", "tracker.sleep_cancelled", "tracker.sleep_requested", "tracker.sleep_due", "tracker.wake"), events)
	}

	@Test
	fun recordsAlignmentSettingsAndButtonEvents(@TempDir directory: Path) {
		val events = mutableListOf<Map<String, Any>>()
		val health = TrackerHealth { type, params -> if (type == "tracker.button") events.add(params) }
		tracker.stayAligned.yawErrors.lockedError.add(Angle.ofDeg(-2f))
		tracker.stayAligned.yawErrors.centerError.add(Angle.ofDeg(3f))
		tracker.stayAligned.yawErrors.neighborError.add(Angle.ofDeg(4.5f))
		tracker.resetsHandler.readDriftCompensationConfig(DriftCompensationConfig().apply { enabled = true })
		fun row(): Map<String, Any> {
			health.pose(Quaternion.IDENTITY)
			val window = health.take(tracker, System.nanoTime())
			return tracker.reading(TrackerStatus.OK, window = window).format().also { window.format(it) { _, _ -> } }
		}
		val first = row()
		assertEquals(0, first["stay_locked"])
		assertEquals(2.0, first["locked_error_deg"])
		assertEquals(3.0, first["center_error_deg"])
		assertEquals(4.5, first["neighbor_error_deg"])
		assertEquals(true, first["drift_requested"])
		assertEquals(false, first["drift_active"])
		val second = row()
		tracker.filteringHandler.readFilteringConfig(FiltersConfig(), Quaternion.IDENTITY)
		val third = row()
		assertEquals("PREDICTION", third["filter_mode"])
		val log = TrackerSampleLog(directory, ObjectMapper())
		log.append(Instant.now(), listOf(first, second, third))
		val profiles = directory.toFile().listFiles()!!.single { it.name.startsWith("tracker-devices-") }.readLines()
		assertEquals(2, profiles.size)
		assertTrue(profiles.last().contains("filter_amount"))
		assertFalse(profiles.last().contains("center_error_deg"))
		for (button in 0..3) health.button(button)
		assertEquals(listOf("single", "double", "held"), events.map { it["action"] })
	}

	@Test
	fun deepCaptureIsOptInAndStopsWithTheServer(@TempDir directory: Path) {
		val json = ObjectMapper()
		fun state() = json.readTree(Files.readString(directory.resolve("deep-state.json")))
		fun request(instance: String, action: String) {
			val command = mapOf("instance" to instance, "time" to System.currentTimeMillis(), "id" to "check", "action" to action)
			Files.writeString(directory.resolve("deep-request.json"), json.writeValueAsString(command))
		}
		DeepRecording(directory).use { control ->
			control.poll()
			assertFalse(state()["running"].asBoolean())
			val key = state()["instance"].asText()
			request(key, "start")
			control.poll()
			val session = requireNotNull(DeepRecording.active)
			val raw = ByteArray(64) { it.toByte() }
			session.hid("1122334455667788", 0x1209, 0x7690, raw)
			raw.fill(0)
			receiver.trackers[0] = tracker
			raw[9] = 127
			HIDCommon.processPacket(raw, 0, 1, receiver, IntArray(4), IntArray(3), IntArray(3), {}, true)
			request(key, "stop")
			control.poll()
			assertEquals(null, DeepRecording.active)
			val lines = GZIPInputStream(Files.newInputStream(session.file)).bufferedReader().use { it.readLines() }.map { json.readTree(it) }
			assertTrue(lines[1]["hid"].binaryValue().contentEquals(ByteArray(64) { it.toByte() }))
			assertEquals("pose_accel", lines[2]["type"].asText())
			assertEquals(7, lines[2]["values"].size())
			assertEquals(0, lines.last()["dropped"].asInt())
			assertEquals(1, state()["frames"].asInt())
			request(key, "start")
			control.poll()
			assertTrue(session.file != DeepRecording.active?.file)
			request(key, "start")
		}
		assertEquals(null, DeepRecording.active)
		DeepRecording(directory).use { it.poll() }
		assertFalse(state()["running"].asBoolean())
		assertEquals(2, directory.resolve("deep-debug").toFile().listFiles()!!.size)
	}

	@Test
	fun switchDisablesSamplingAndStatusUntilReenabled(@TempDir directory: Path) {
		val setting = directory.resolve("tracker-monitor-enabled.txt")
		val events = java.util.concurrent.CopyOnWriteArrayList<String>()
		val policy = TrackerLogRetention(directory)
		assertTrue(policy.enabled(false))
		Files.writeString(setting, "false\n")
		SlimeTrackerMonitor({ _, event, _ -> events.add(event) }) { listOf(tracker) }.use { monitor ->
			monitor.configure(directory)
			val start = System.nanoTime()
			fun tick(s: Long) = monitor.tick(start + TimeUnit.SECONDS.toNanos(s))
			fun awaitEnabled(value: Boolean) {
				val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
				while (monitor.enabled != value && System.nanoTime() < deadline) Thread.sleep(5)
				assertEquals(value, monitor.enabled)
			}
			assertFalse(monitor.enabled)
			monitor.onTrackerStatusChanged(tracker, TrackerStatus.DISCONNECTED, TrackerStatus.OK)
			assertEquals(null, tracker.diagnosticHealth)
			Files.writeString(setting, "true\n")
			tick(1)
			awaitEnabled(true)
			monitor.onTrackerStatusChanged(tracker, TrackerStatus.DISCONNECTED, TrackerStatus.OK)
			tick(2)
			assertTrue(tracker.diagnosticHealth != null)
			// Wait for the queued batch before changing the preference again.
			val until = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
			while (!events.contains("tracker.sample") && System.nanoTime() < until) Thread.sleep(5)
			Files.writeString(setting, "false\n")
			tick(3)
			awaitEnabled(false)
			tick(4)
			monitor.onTrackerStatusChanged(tracker, TrackerStatus.OK, TrackerStatus.TIMED_OUT)
			assertEquals(null, tracker.diagnosticHealth)
		}
		assertEquals(listOf("tracker.status", "tracker.sample"), events)
	}

	@Test
	fun supportsDirectUsbAndUdpAndOmitsMissingReadings() {
		val records = mutableListOf<Map<String, Any>>()
		receiver.viaReceiver = false
		tracker.batteryLevel = 0f
		tracker.temperature = Float.NaN
		val udp = object : Device(DeviceOrigin.UDP) {
			override val hardwareIdentifier = "00:11:22:33:44:aa"
		}
		val extra = Tracker(udp, 13, "private", trackerPosition = null, trackerNum = 1).apply {
			status = TrackerStatus.OK
			batteryLevel = -1f
		}
		SlimeTrackerMonitor({ _, _, rows -> records.addAll(rows) }) { listOf(tracker, extra) }.use {
			it.tick(System.nanoTime() + TimeUnit.SECONDS.toNanos(1))
		}
		assertEquals("usb", records[0]["mode"])
		assertFalse(records[0].containsKey("battery_pct"))
		assertFalse(records[0].containsKey("temperature_c"))
		assertEquals("udp", records[1]["mode"])
		assertEquals("0011223344AA", records[1]["hardwareId"])
		assertEquals(1, records[1]["sensor"])
		assertEquals(0, records[1]["battery_pct"])
		assertFalse(records[1].containsKey("loss_pct"))
	}
}
