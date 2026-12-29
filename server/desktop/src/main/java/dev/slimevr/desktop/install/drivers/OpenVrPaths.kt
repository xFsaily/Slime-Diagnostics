package dev.slimevr.desktop.install.drivers

import com.fasterxml.jackson.databind.DeserializationFeature
import com.fasterxml.jackson.databind.ObjectMapper
import com.fasterxml.jackson.databind.node.ObjectNode
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/** Snapshot of the current user's OpenVR path registry. Never create or reset it. */
internal class OpenVrPaths(private val file: Path) {
	private val original = Files.readAllBytes(file)
	private val root = mapper.readTree(original) as ObjectNode
	val runtime: Path
	private val entries: List<String>

	init {
		require(root.path("jsonid").asText() == "vrpathreg" && root.path("version").asInt() == 1)
		runtime = Path.of(root.path("runtime").path(0).asText())
		require(runtime.isAbsolute)
		val drivers = root.path("external_drivers")
		require(drivers.isMissingNode || drivers.isNull || drivers.isArray)
		entries = drivers.map {
			require(it.isTextual)
			it.textValue()
		}
	}

	fun contains(driver: Path) = entries.any { Path.of(it).normalize() == driver }

	fun refresh() = OpenVrPaths(file)

	// vrpathreg on some Windows code pages writes non-UTF-8 argv bytes and still
	// returns success. Only change our exact entry, retaining every other setting.
	fun updateUnicodePath(driver: Path, remove: Boolean) {
		require(driver.isAbsolute && driver.toString().any { it.code > 127 })
		require(Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS))
		if (contains(driver) != remove) return
		val updated = root.deepCopy()
		val paths = updated.putArray("external_drivers")
		for (entry in entries) {
			if (Path.of(entry).normalize() != driver) paths.add(entry)
		}
		if (!remove) paths.add(driver.toString())
		val pending = Files.createTempFile(file.parent, "openvrpaths-", ".tmp")
		try {
			Files.write(pending, mapper.writerWithDefaultPrettyPrinter().writeValueAsBytes(updated))
			check(original.contentEquals(Files.readAllBytes(file))) { "OpenVR registry changed during setup" }
			Files.move(pending, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
		} finally {
			Files.deleteIfExists(pending)
		}
	}

	companion object {
		private val mapper = ObjectMapper()
			.enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
			.enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)

		fun current(): OpenVrPaths? {
			val override = System.getenv("VR_PATHREG_OVERRIDE")?.takeIf { it.isNotBlank() }
			val file = if (override != null) {
				Path.of(override)
			} else {
				Path.of(System.getenv("LOCALAPPDATA") ?: return null, "openvr/openvrpaths.vrpath")
			}
			if (!file.isAbsolute || !Files.isRegularFile(file) || Files.size(file) > 1024 * 1024) return null
			return OpenVrPaths(file)
		}
	}
}
