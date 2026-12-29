package dev.slimevr.diagnostics.logging

import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.time.LocalDate
import java.time.ZoneOffset

/** Expire only tracker sampling files. UTC is the day boundary used by the writer. */
internal class TrackerLogRetention(private val directory: Path) {
	private val setting = directory.resolve("tracker-retention-days.txt")
	private val monitor = directory.resolve("tracker-monitor-enabled.txt")
	private var monitorWarned = false

	// Read only at startup and on the background writer. Missing = default on.
	fun enabled(previous: Boolean): Boolean = try {
		val value = if (Files.notExists(monitor, NOFOLLOW_LINKS)) {
			true
		} else {
			check(Files.isRegularFile(monitor, NOFOLLOW_LINKS) && Files.size(monitor) <= 16)
			Files.readString(monitor).trim().toBooleanStrict()
		}
		monitorWarned = false
		value
	} catch (failure: Exception) {
		if (!monitorWarned) logWarning("[Test debug] Cannot read monitoring switch", failure)
		monitorWarned = true
		previous
	}
	private val sample = Regex("""(trackers|tracker-devices)-(\d{4}-\d{2}-\d{2})(_\d{13}_\d{1,20})?\.jsonl""")
	private var lastCheck: Pair<LocalDate, Int>? = null
	private var warned = false

	// Called on the background writer, even when no tracker is connected.
	fun applyIfChanged(today: LocalDate = LocalDate.now(ZoneOffset.UTC)) {
		try {
			if (!Files.isDirectory(directory, NOFOLLOW_LINKS)) return
			val days = if (Files.notExists(setting, NOFOLLOW_LINKS)) {
				7
			} else {
				// A damaged preference must not silently shorten a longer retention.
				check(Files.isRegularFile(setting, NOFOLLOW_LINKS) && Files.size(setting) <= 32)
				val text = Files.readString(setting).trim()
				check(text.matches(Regex("[1-9][0-9]{0,9}")))
				text.toInt()
			}
			val current = today to days
			if (lastCheck == current) return
			val oldest = today.minusDays(days - 1L)
			Files.newDirectoryStream(directory).use { files ->
				for (file in files) {
					val match = sample.matchEntire(file.fileName.toString()) ?: continue
					val (kind, date, session) = match.destructured
					if (kind == "tracker-devices" && session.isEmpty()) continue
					val day = runCatching { LocalDate.parse(date) }.getOrNull() ?: continue
					if (day >= oldest || !Files.isRegularFile(file, NOFOLLOW_LINKS)) continue
					// Delete data first. If that fails, keep its index for the next attempt.
					val data = directory.resolve("trackers-$date$session.jsonl")
					if (Files.isRegularFile(data, NOFOLLOW_LINKS)) Files.deleteIfExists(data)
					if (session.isNotEmpty() && Files.notExists(data, NOFOLLOW_LINKS)) {
						val index = directory.resolve("tracker-devices-$date$session.jsonl")
						if (Files.isRegularFile(index, NOFOLLOW_LINKS)) Files.deleteIfExists(index)
					}
				}
			}
			lastCheck = current
			warned = false
		} catch (failure: Exception) {
			if (!warned) logWarning("[Test debug] Could not apply tracker log retention", failure)
			warned = true
		}
	}
}
