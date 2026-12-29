package dev.slimevr.desktop.install.drivers

import dev.slimevr.desktop.writeWindowsDriverResult
import io.eiren.util.logging.LogManager
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.ByteArrayOutputStream
import java.io.PrintStream
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path

class WindowsDriverTest {
	@TempDir
	lateinit var temp: Path
	private val driver get() = temp.resolve("我的 设备/resources/slimevr-openvr-driver-win64")
	private val steam get() = temp.resolve("Steam Library/SteamVR")
	private val tool get() = steam.resolve("bin/win64/vrpathreg.exe")
	private val calls = mutableListOf<Pair<String, String>>()
	private val registered = mutableSetOf<String>()
	private val find = "finddriver" to "slimevr"

	private fun file(path: Path) {
		Files.createDirectories(path.parent)
		Files.createFile(path)
	}

	@BeforeEach
	fun prepare() {
		file(tool)
		file(driver.resolve("driver.vrdrivermanifest"))
		file(driver.resolve("bin/win64/driver_slimevr.dll"))
		file(driver.resolve("resources/settings/default.vrsettings"))
	}

	private fun run(remove: Boolean = false, location: Path? = steam) =
		Windows().configure(driver, location, remove) { exe, action, argument ->
			assertEquals(tool, exe)
			calls.add(action to argument)
			when (action) {
				"finddriver" -> when (registered.size) {
					0 -> 1
					1 -> 0
					else -> 2
				}
				"adddriver" -> 0.also { registered.add(argument) }
				"removedriver" -> 0.also { registered.remove(argument) }
				else -> error("Unexpected command $action")
			}
		}

	@Test
	fun installRetryAndUpgradeAreIdempotent() {
		run(location = null)
		run(location = temp.resolve("missing"))
		assertTrue(calls.isEmpty())
		run()
		run()
		run()
		assertEquals(listOf(find, "adddriver" to driver.toString(), find, find), calls)
		assertEquals(setOf(driver.toString()), registered)
	}

	@Test
	fun unicodeRegistrationPreservesOtherSettingsAndChecksRecognition() {
		val registry = temp.resolve("openvrpaths.vrpath")
		val root = steam.toString().replace('\\', '/')
		Files.writeString(
			registry,
			"""{"version":1,"jsonid":"vrpathreg","runtime":["$root"],"external_drivers":["$root/other"],"extra":42}""",
		)
		fun update(remove: Boolean) =
			Windows().configure(driver, steam, remove, OpenVrPaths(registry)) { _, action, argument ->
				assertEquals("finddriver", action)
				assertEquals("slimevr", argument)
				if (OpenVrPaths(registry).contains(driver)) 0 else 1
			}
		assertEquals("adddriver verified", update(false))
		assertEquals("driver already installed", update(false))
		assertEquals("removedriver verified", update(true))
		val before = Files.readString(registry)
		assertEquals("no registration for this application", update(true))
		assertEquals(before, Files.readString(registry))
		assertTrue(before.contains("other") && before.contains("42"))
	}

	@Test
	fun concurrentChangesDoNotGetOverwritten() {
		val registry = temp.resolve("openvrpaths.vrpath")
		val root = steam.toString().replace('\\', '/')
		Files.writeString(registry, """{"version":1,"jsonid":"vrpathreg","runtime":["$root"],"external_drivers":null}""")
		val snapshot = OpenVrPaths(registry)
		Files.writeString(registry, "changed")
		assertThrows(IllegalStateException::class.java) { snapshot.updateUnicodePath(driver, false) }
		assertEquals("changed", Files.readString(registry))
	}

	@Test
	fun respectsSteamDriversFolder() {
		file(steam.resolve("drivers/slimevr/driver.vrdrivermanifest"))
		run()
		assertTrue(calls.isEmpty())
	}

	@Test
	fun respectsExternalAndDuplicateDrivers() {
		registered.add("other")
		run()
		registered.add("other2")
		run()
		assertEquals(listOf(find, find), calls)
	}

	@Test
	fun uninstallOnlyRemovesThisInstallPathEvenWithOtherCopies() {
		run()
		registered.add("official")
		run(remove = true)
		assertEquals("removedriver" to driver.toString(), calls.last())
		assertEquals(setOf("official"), registered)
	}

	@Test
	fun incompleteBundleDoesNotRegister() {
		Files.delete(driver.resolve("bin/win64/driver_slimevr.dll"))
		assertEquals("incomplete driver", run())
		assertTrue(calls.isEmpty())
	}

	@Test
	fun lookupErrorsDoNotTriggerRegistration() {
		for (code in listOf(-1, -2, 3, null)) {
			Windows().configure(driver, steam, false) { _, action, _ ->
				assertEquals("finddriver", action)
				code
			}
		}
	}

	@Test
	fun failedRegistrationIsRetried() {
		for (code in listOf(-1, null)) {
			val result = Windows().configure(driver, steam, false) { _, action, _ ->
				if (action == "finddriver") 1 else code
			}
			assertEquals(if (code == null) "adddriver timed out" else "adddriver returned -1", result)
		}
		run()
		assertEquals(setOf(driver.toString()), registered)
	}

	@Test
	fun driverCommandWritesResultToOriginalStdoutAfterLogManagerRedirect() {
		val previousOut = System.out
		val previousErr = System.err
		val captured = ByteArrayOutputStream()
		val fakeProcessOut = PrintStream(captured, true, StandardCharsets.UTF_8)
		try {
			System.setOut(fakeProcessOut)
			val processOut = System.out
			writeWindowsDriverResult(processOut, false) {
				// Mirrors LogManager's static initializer replacing System.out.
				System.setOut(PrintStream(ByteArrayOutputStream(), true))
				LogManager.info("SteamVR driver: adddriver verified")
				"adddriver verified"
			}
		} finally {
			System.setOut(previousOut)
			System.setErr(previousErr)
		}
		assertEquals(
			"SLIMEVR_DRIVER_RESULT=adddriver verified",
			captured.toString(StandardCharsets.UTF_8).trim(),
		)
	}

	@Test
	fun inspectReportsMissingOrInstalledWithoutModifyingOpenVrPaths() {
		val registry = temp.resolve("openvrpaths.vrpath")
		val root = steam.toString().replace('\\', '/')
		val initial = """{"version":1,"jsonid":"vrpathreg","runtime":["$root"],"external_drivers":[]}"""
		Files.writeString(registry, initial)
		val seen = mutableListOf<Pair<String, String>>()
		val probe = { _: Path, action: String, argument: String ->
			seen.add(action to argument)
			assertEquals("finddriver", action)
			assertEquals("slimevr", argument)
			if (registered.isEmpty()) 1 else 0
		}
		assertEquals("driver missing", Windows().inspect(driver, steam, OpenVrPaths(registry), probe))
		assertEquals(initial, Files.readString(registry))
		registered.add("existing")
		assertEquals("driver already installed", Windows().inspect(driver, steam, OpenVrPaths(registry), probe))
		assertEquals(listOf(find, find), seen)
		assertEquals("SteamVR unavailable", Windows().inspect(driver, null, OpenVrPaths(registry), probe))
		file(steam.resolve("drivers/slimevr/driver.vrdrivermanifest"))
		assertEquals("using SteamVR drivers folder", Windows().inspect(driver, steam, OpenVrPaths(registry), probe))
		assertEquals(initial, Files.readString(registry))
	}
}
