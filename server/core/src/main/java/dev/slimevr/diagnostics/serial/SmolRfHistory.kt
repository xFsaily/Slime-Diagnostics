package dev.slimevr.diagnostics.serial

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import dev.slimevr.diagnostics.wire.SmolRfTestStage
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.util.Comparator

internal data class SmolRfHistoryEntry(
	val id: String,
	val startedAt: String,
	val mode: String?,
	val portA: String?,
	val serialA: String?,
	val portB: String?,
	val serialB: String?,
	val stage: Int,
	val placements: List<SmolRfHistoryPlacement>,
)

internal data class SmolRfHistoryPlacement(
	val step: Int,
	val result: SmolRfResult,
	val aToBEmptyStreak: Int,
	val bToAEmptyStreak: Int,
)

internal object SmolRfHistory {
	private val logName = Regex("rf-test-\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}\\.\\d{3}Z-\\d+-\\d+\\.jsonl")
	private val mapper = ObjectMapper()
	private data class EmptyRounds(var consecutive: Int = 0, var longest: Int = 0)

	fun list(logDirectory: Path): List<SmolRfHistoryEntry> {
		val directory = logDirectory.resolve("rf-tests")
		if (Files.notExists(directory)) return emptyList()
		return Files.list(directory).use { paths ->
			paths.sorted(Comparator.reverseOrder()).map(::read).filter { it != null }.map { it!! }.toList()
		}
	}

	fun archive(logDirectory: Path, id: String) {
		if (!logName.matches(id)) throw IOException("Invalid RF history identifier")
		val source = logDirectory.resolve("rf-tests").resolve(id)
		if (read(source) == null) throw IOException("RF history record unavailable")
		val archive = Files.createDirectories(logDirectory.resolve("archive").resolve("removed-rf-history"))
		Files.move(source, archive.resolve(id))
	}

	private fun read(file: Path): SmolRfHistoryEntry? {
		val id = file.fileName.toString()
		if (!logName.matches(id) || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return null
		return try {
			val lastLine = RandomAccessFile(file.toFile(), "r").use { input ->
				val size = minOf(input.length(), 8192).toInt()
				val tail = ByteArray(size)
				input.seek(input.length() - size)
				input.readFully(tail)
				tail.decodeToString().trimEnd().substringAfterLast('\n')
			}
			val finish = mapper.readTree(lastLine) ?: return null
			if (finish.text("event") != "test_finished") return null
			val stage = when (finish.text("stage")) {
				"COMPLETE" -> SmolRfTestStage.COMPLETE
				"STOPPED" -> SmolRfTestStage.STOPPED
				"FAILED" -> SmolRfTestStage.FAILED
				else -> return null
			}
			val start = Files.newBufferedReader(file).use { mapper.readTree(it.readLine()) } ?: return null
			if (start.text("event") != "test_requested") return null
			val startedAt = start.text("time") ?: return null
			val mode = start.text("mode")
			val steps = when (mode) {
				"guided" -> SmolRfMode.GUIDED.placements
				"screening" -> SmolRfMode.SCREENING.placements
				else -> emptyList()
			}
			val placements = if (stage == SmolRfTestStage.COMPLETE && steps.isNotEmpty()) readPlacements(file, steps) else emptyList()
			SmolRfHistoryEntry(
				id, startedAt, mode,
				start.path("board_a").text("port"), finish.text("serial_a") ?: start.path("board_a").text("serial"),
				start.path("board_b").text("port"), finish.text("serial_b") ?: start.path("board_b").text("serial"),
				stage,
				placements,
			)
		} catch (_: IOException) {
			null
		}
	}

	private fun readPlacements(file: Path, steps: List<Int>): List<SmolRfHistoryPlacement> {
		val results = mutableMapOf<Int, SmolRfResult>()
		val emptyRounds = mutableMapOf<Pair<Int, String>, EmptyRounds>()
		Files.newBufferedReader(file).useLines { lines ->
			lines.filter { it.contains("\"GUIDE_STEP_COMPLETE\"") || it.contains("\"rf_round\"") }.forEach { line ->
				val event = runCatching { mapper.readTree(line) }.getOrNull() ?: return@forEach
				val step = event.path("guide_step").asInt()
				if (step !in steps) return@forEach
				when (event.text("event")) {
					"stage" -> {
						if (event.text("stage") != "GUIDE_STEP_COMPLETE") return@forEach
						val aToB = event.path("a_to_b").direction() ?: return@forEach
						val bToA = event.path("b_to_a").direction() ?: return@forEach
						results[step] = SmolRfResult(aToB, bToA)
					}
					"rf_round" -> {
						val board = event.text("board") ?: return@forEach
						if (board != "A" && board != "B") return@forEach
						// The boards take turns initiating the forward direction.
						val direction = event.path("forward").direction() ?: return@forEach
						val rounds = emptyRounds.getOrPut(step to board, ::EmptyRounds)
						rounds.consecutive = if (direction.sent > 0 && direction.received == 0) rounds.consecutive + 1 else 0
						rounds.longest = maxOf(rounds.longest, rounds.consecutive)
					}
				}
			}
		}
		return steps.mapNotNull { step ->
			val result = results[step] ?: return@mapNotNull null
			SmolRfHistoryPlacement(
				step, result,
				(emptyRounds[step to "A"]?.longest ?: 0).coerceAtMost(255),
				(emptyRounds[step to "B"]?.longest ?: 0).coerceAtMost(255),
			)
		}
	}

	private fun JsonNode.direction(): SmolRfDirection? {
		val sent = path("sent").asInt(-1)
		val received = path("received").asInt(-1)
		if (sent !in 0..65535 || received !in 0..sent) return null
		val rssi = path("rssi_dbm").takeIf { it.isNumber }?.floatValue()?.takeIf { it.isFinite() }
		return SmolRfDirection(sent, received, rssi)
	}

	private fun JsonNode.text(field: String) = path(field).textValue()?.takeIf { it.isNotBlank() }
}
