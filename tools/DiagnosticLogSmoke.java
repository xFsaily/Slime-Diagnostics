import com.fasterxml.jackson.databind.ObjectMapper;
import dev.slimevr.diagnostics.logging.TrackerSampleLog;
import dev.slimevr.diagnostics.logging.TestDebugLog;
import dev.slimevr.diagnostics.serial.SmolRfDebugLog;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

// Invoked in an empty temporary directory. Exercise the compiled writer, never the desktop server.
class DiagnosticLogSmoke {
	// Kotlin record() takes a generic Pair vararg. Both calls supply an empty array.
	@SuppressWarnings("unchecked")
	private static void writeRadioEvents() {
		try (SmolRfDebugLog radio = new SmolRfDebugLog(99L)) {
			radio.record("test_requested");
			radio.record("test_finished");
		}
	}

	public static void main(String[] metrics) throws Exception {
		Path root = Files.createDirectory(Path.of("test-logs"));
		TestDebugLog events = TestDebugLog.INSTANCE;
		events.initialize(root);
		events.serverStarted();
		Path directory = root.resolve("test-debug");
		Path marker = directory.resolve("server.running");
		if (!Files.isRegularFile(marker)) throw new AssertionError("Missing session marker");
		events.serialSent("COM17", "custom private_argument");
		writeRadioEvents();
		try (var files = Files.list(root.resolve("rf-tests"))) {
			if (files.count() != 1) throw new AssertionError("Unexpected radio log count");
		}
		TrackerSampleLog log = new TrackerSampleLog(directory, new ObjectMapper());
		Map<String, Object> all = new LinkedHashMap<>();
		all.put("hardwareId", "010203040506");
		all.put("serial", "1234567890ABCDEF");
		all.put("sensor", 3);
		all.put("mode", "wireless");
		all.put("status", "OK");
		for (int i = 0; i < metrics.length; i++) {
			// Distinct sentinels make a reordered column visible after export.
			all.put(metrics[i], metrics[i].equals("calibrated") ? false : i + 1);
		}
		Map<String, Object> sparse = Map.of(
			"hardwareId", "010203040506", "serial", "1234567890ABCDEF", "sensor", 3, "mode", "wireless",
			"status", "BUSY", "windows_hit", 255, "windows_missed", 0, "neighbor_error_deg", -4.5
		);
		log.append(Instant.now(), List.of(all, sparse));
		events.serverStopped("normal");
		if (Files.exists(marker)) throw new AssertionError("Session marker was not removed");
	}
}
