import dev.slimevr.VRServer;
import dev.slimevr.config.ConfigManager;
import dev.slimevr.serial.SerialHandlerStub;
import dev.slimevr.websocketapi.WebSocketVRBridge;
import java.nio.file.Files;
import java.nio.file.Path;

// Source-mode smoke test. Never start the VR loop, UDP trackers or desktop serial provider.
class DiagnosticSocketSmoke {
	public static void main(String[] args) {
		try {
			System.setProperty("slimevr.websocket.bind", "127.0.0.1");
			System.setProperty("slimevr.websocket.port", "0");
			Path temp = Files.createTempDirectory("diagnostics-smoke-");
			temp.toFile().deleteOnExit();
			Path config = temp.resolve("test.yml");
			config.toFile().deleteOnExit();
			ConfigManager manager = new ConfigManager(config.toString());
			manager.loadConfig();
			VRServer server = new VRServer(manager);
			if (!(server.serialHandler instanceof SerialHandlerStub))
				throw new AssertionError("This test requires a stub serial backend");
			var bridge = (WebSocketVRBridge) server.getVRBridge(b -> b instanceof WebSocketVRBridge);
			bridge.startBridge();
			try {
				for (int i = 0; i < 200 && bridge.getPort() == 0; i++)
					Thread.sleep(25);
				if (bridge.getPort() == 0)
					throw new AssertionError("No loopback port");
				// SlimeVR redirects System.out to its logger, so signal readiness on the original pipe.
				var ready = new java.io.PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), true);
				ready.println("DIAGNOSTICS_TEST_PORT=" + bridge.getPort());
				System.in.read();
			} finally {
				bridge.stopBridge();
			}
			System.exit(0);
		} catch (Throwable error) {
			error.printStackTrace();
			System.exit(1);
		}
	}
}
