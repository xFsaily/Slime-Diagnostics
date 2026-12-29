import dev.slimevr.desktop.DesktopExitKt;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.StringReader;
import java.net.InetAddress;
import java.net.ServerSocket;

// Test the desktop command reader without starting the server or opening devices.
class DiagnosticExitSmoke {
    public static void main(String[] args) throws Exception {
        if (args.length == 1 && args[0].equals("--pipe")) {
            try (var listener = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
                System.out.println(listener.getLocalPort());
                boolean owned = Boolean.getBoolean("slimevr.desktop.exitOnStdinClose");
                if (!DesktopExitKt.awaitDesktopExit(owned, new BufferedReader(new InputStreamReader(System.in))))
                    throw new AssertionError("owned pipe did not request exit");
            }
            return;
        }
        for (boolean owned : new boolean[]{false, true}) {
            var input = new BufferedReader(new StringReader("other\nexit\n"));
            if (!DesktopExitKt.awaitDesktopExit(owned, input))
                throw new AssertionError("explicit exit");
            if (DesktopExitKt.awaitDesktopExit(owned, input) != owned)
                throw new AssertionError("stdin EOF");
            input.close();
            if (DesktopExitKt.awaitDesktopExit(owned, input) != owned)
                throw new AssertionError("broken pipe");
        }
        System.out.println("OK  Desktop exit, EOF and broken pipe, standalone EOF preserved");
    }
}
