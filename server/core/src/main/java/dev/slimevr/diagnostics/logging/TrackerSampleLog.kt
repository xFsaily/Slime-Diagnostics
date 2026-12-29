package dev.slimevr.diagnostics.logging

import com.fasterxml.jackson.databind.ObjectMapper
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardOpenOption.APPEND
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * The server's single diagnostic writer calls this once per second. A separate
 * index lets an export decode just the tail of a long session. Each restart
 * and UTC day gets its own file pair so local profile numbers never collide.
 */
internal class TrackerSampleLog(private val directory: Path, private val mapper: ObjectMapper) {
	private var day: LocalDate? = null
	private lateinit var devices: Path
	private lateinit var samples: Path
	private val profiles = mutableMapOf<Map<String, Any>, Int>()

	private val identity = setOf(
		"hardwareId", "tracker_id", "serial", "sensor", "mode", "imu", "mag",
		"board", "mcu", "version", "firmware_date", "position", "mount_x_deg", "mount_y_deg", "mount_z_deg",
		"mount_fix_x_deg", "mount_fix_y_deg", "mount_fix_z_deg", "filter_mode", "filter_amount",
		"drift_requested", "drift_active", "drift_allowed", "drift_prediction", "drift_amount", "drift_max_resets",
		"hide_yaw_correction", "stay_enabled",
	)

	// Keep this order aligned with the CSV metrics in gui/dev/test-debug-log.ts.
	private val metrics = listOf(
		"tps", "rssi_dbm", "received", "lost", "loss_pct",
		"battery_pct", "voltage_v", "temperature_c", "ping_ms", "calibrated",
		"pose_count", "pose_age_ms", "max_gap_ms", "rssi_min_dbm",
		"rssi_max_dbm", "rotation_delta_deg", "accel_delta_ms2", "hid_reports",
		"rx_trackers", "rx_reports", "rx_poses", "rot_x_deg",
		"rot_y_deg", "rot_z_deg", "accel_x_ms2", "accel_y_ms2",
		"accel_z_ms2", "mag_x_mg", "mag_y_mg", "mag_z_mg",
		"mag_mg", "battery_remaining_s",
		"windows_hit", "windows_missed", "yaw_correction_deg", "filter_delta_deg",
		"stay_locked", "locked_error_deg", "center_error_deg", "neighbor_error_deg",
	)

	// v4: [millis, profile, status, base36 presence mask, ...present values].
	// Each line can be decoded independently even when exporting only a file tail.
	// Bit 0 = tps. Append new fields at the end. JS decodes this as a safe integer.
	init {
		require(metrics.size <= 53)
	}

	fun append(now: Instant, rows: List<Map<String, Any>>) {
		if (rows.isEmpty()) return
		try {
			writeBatch(now, rows)
		} catch (_: NoSuchFileException) {
			// A manual clear can remove a file between the check and the append.
			// Retry once with a fresh index instead of recreating orphaned samples.
			day = null
			writeBatch(now, rows)
		}
	}

	private fun writeBatch(now: Instant, rows: List<Map<String, Any>>) {
		val date = now.atZone(ZoneOffset.UTC).toLocalDate()
		val millis = now.toEpochMilli()
		if (day != date || !Files.exists(devices) || !Files.exists(samples)) {
			devices = Files.createTempFile(directory, "tracker-devices-${date}_${millis}_", ".jsonl")
			samples = Files.createFile(directory.resolve(devices.fileName.toString().replaceFirst("tracker-devices-", "trackers-")))
			profiles.clear()
			day = date
		}

		val lines = buildString {
			for (row in rows) {
				val info = row.filterKeys { it in identity }
				val key = profiles.getOrPut(info) {
					val next = profiles.size + 1
					// Publish the profile before any sample that refers to it.
					val entry = mapOf("profile" to next, "time" to now.toString()) + info
					Files.writeString(devices, mapper.writeValueAsString(entry) + "\n", APPEND)
					next
				}
				val values = ArrayList<Any>(metrics.size + 4)
				values.add(millis)
				values.add(key)
				values.add(row.getValue("status"))
				values.add("")
				var mask = 0L
				for (i in metrics.indices) {
					val value = row[metrics[i]] ?: continue
					mask = mask or (1L shl i)
					// Strip redundant ".0" only for exactly integral readings.
					values.add(when (value) {
						is Double -> if (value.toInt().toDouble() == value) value.toInt() else value
						is Float -> if (value.toInt().toDouble() == value.toDouble()) value.toInt() else value
						else -> value
					})
				}
				values[3] = mask.toString(36)
				append(mapper.writeValueAsString(values)).append('\n')
			}
		}
		Files.writeString(samples, lines, APPEND)
	}
}
