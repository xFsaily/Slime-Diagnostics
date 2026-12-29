package dev.slimevr.desktop.install.drivers

import com.sun.jna.platform.win32.Advapi32Util
import com.sun.jna.platform.win32.WinReg
import io.eiren.util.logging.LogManager
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit

class Windows {
	fun updateWindows() = manageDriver(remove = false)

	fun manageDriver(remove: Boolean): String {
		// Driver setup is optional. Registry or runtime failures must not block USB diagnostics.
		val result = try {
			val registry = OpenVrPaths.current()
			if (registry == null) {
				"OpenVR paths not initialized"
			} else {
				configure(bundledDirectory(), steamVRLocation(), remove, registry, ::runVrPathReg)
			}
		} catch (error: Exception) {
			LogManager.warning("SteamVR driver setup failed", error)
			"setup failed"
		} catch (error: LinkageError) {
			LogManager.warning("SteamVR registry access unavailable", error)
			"registry unavailable"
		}
		LogManager.info("SteamVR driver: $result")
		return result
	}

	fun checkDriverStatus(): String {
		// Read-only probe for portable builds. Must never create or edit OpenVR paths.
		val result = try {
			val registry = OpenVrPaths.current()
			if (registry == null) {
				"OpenVR paths not initialized"
			} else {
				inspect(bundledDirectory(), steamVRLocation(), registry, ::runVrPathReg)
			}
		} catch (error: Exception) {
			LogManager.warning("SteamVR driver check failed", error)
			"check failed"
		} catch (error: LinkageError) {
			LogManager.warning("SteamVR registry access unavailable", error)
			"registry unavailable"
		}
		LogManager.info("SteamVR driver check: $result")
		return result
	}

	private fun steamVRLocation(): Path? {
		val key = "Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 250820"
		for (root in listOf("SOFTWARE", "SOFTWARE\\WOW6432Node")) {
			val location = runCatching {
				Path.of(Advapi32Util.registryGetStringValue(WinReg.HKEY_LOCAL_MACHINE, "$root\\$key", "InstallLocation"))
			}.getOrNull() ?: continue
			if (location.isAbsolute && location.fileName?.toString().equals("SteamVR", ignoreCase = true) &&
				Files.isRegularFile(location.resolve(VRPATHREG))
			) {
				return location
			}
		}
		return null
	}

	private fun runVrPathReg(exe: Path, action: String, argument: String): Int? {
		val child = ProcessBuilder(exe.toString(), action, argument)
			.directory(exe.parent.toFile())
			.redirectErrorStream(true)
			.redirectOutput(ProcessBuilder.Redirect.DISCARD)
			.start()
		try {
			return if (child.waitFor(4, TimeUnit.SECONDS)) child.exitValue() else null
		} finally {
			if (child.isAlive) child.destroyForcibly()
		}
	}

	internal fun inspect(
		driver: Path,
		steam: Path?,
		registry: OpenVrPaths? = null,
		run: (Path, String, String) -> Int?,
	): String {
		val tool = steam?.resolve(VRPATHREG)
		if (tool == null || !Files.isRegularFile(tool)) return "SteamVR unavailable"
		require(driver.isAbsolute && driver.fileName.toString() == DRIVER)
		if (!REQUIRED_FILES.all { Files.isRegularFile(driver.resolve(it)) }) {
			return "incomplete driver"
		}
		// Check the active runtime, but only execute the tool from Steam's registered installation.
		val runtime = registry?.runtime ?: steam
		if (!Files.isDirectory(runtime)) return "runtime unavailable"
		if (Files.exists(runtime.resolve("drivers/slimevr"))) return "using SteamVR drivers folder"
		val found = run(tool, "finddriver", "slimevr") ?: return "driver lookup timed out"
		if (!shouldInstallDriver(found)) return getDriverInstallSkipReason(found)
		if (registry?.contains(driver) == true) return "driver listed but unrecognized"
		return "driver missing"
	}

	internal fun configure(
		driver: Path,
		steam: Path?,
		remove: Boolean,
		registry: OpenVrPaths? = null,
		run: (Path, String, String) -> Int?,
	): String {
		val tool = steam?.resolve(VRPATHREG)
		if (tool == null || !Files.isRegularFile(tool)) return "SteamVR unavailable"
		require(driver.isAbsolute && driver.fileName.toString() == DRIVER)
		if (remove && registry?.contains(driver) == false) return "no registration for this application"
		if (!remove) {
			val precheck = inspect(driver, steam, registry, run)
			if (precheck != "driver missing") return precheck
		}

		// Always remove by absolute path. Other SlimeVR installations share the same driver name.
		val action = if (remove) "removedriver" else "adddriver"
		if (registry != null && driver.toString().any { it.code > 127 }) {
			registry.updateUnicodePath(driver, remove)
		} else {
			val exit = run(tool, action, driver.toString()) ?: return "$action timed out"
			if (exit != 0 || registry == null) return "$action returned $exit"
		}
		if (registry.refresh().contains(driver) != !remove) return "$action failed readback"
		if (!remove && run(tool, "finddriver", "slimevr") != 0) return "driver not recognized after registration"
		return "$action verified"
	}

	companion object {
		private const val VRPATHREG = "bin/win64/vrpathreg.exe"
		private const val DRIVER = "slimevr-openvr-driver-win64"
		private val REQUIRED_FILES = listOf(
			"driver.vrdrivermanifest",
			"bin/win64/driver_slimevr.dll",
			"resources/settings/default.vrsettings",
		)

		// NSIS and the shortcut can start in different working directories.
		fun bundledDirectory(): Path =
			Path.of(Windows::class.java.protectionDomain.codeSource.location.toURI()).parent.resolve(DRIVER)
	}
}
