"""Negative controls for the refactor checks. No device or application data is used."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest


check = runpy.run_path(str(Path(__file__).with_name("check_refactor.py")))
baseline = json.loads(check["BASELINE"].read_text("utf-8"))
rpc = baseline["schema"]["rpc.fbs"]


class RefactorTests(unittest.TestCase):
    def test_logging_is_independent_of_tracker_and_server_types(self):
        boundary = check["check_logging_boundary"]
        boundary("sample", "import dev.slimevr.diagnostics.logging.SampleStatus")
        for dependency in ("dev.slimevr.VRServer", "dev.slimevr.tracking.trackers.Tracker",
                           "dev.slimevr.diagnostics.hid.HidBinding", "io.eiren.util.logging.LogManager",
                           "solarxr_protocol.HardwareInfo"):
            with self.subTest(dependency=dependency), self.assertRaises(ValueError):
                boundary("sample", "import " + dependency)

    def test_tracker_metric_bits_are_append_only_and_fit_javascript(self):
        def check_order(values):
            source = "private val metrics = listOf(" + json.dumps(values)[1:-1] + ")"
            return check["check_tracker_metrics"](["a", "b"], source)

        self.assertEqual(check_order(["a", "b", "c"]), ["a", "b", "c"])
        excess = ["a", "b"] + [str(i) for i in range(52)]
        for invalid in (["b", "a"], ["a"], ["a", "b", "a"], excess):
            with self.subTest(columns=len(invalid)), self.assertRaises(ValueError):
                check_order(invalid)

    def test_gui_boundary_keeps_platform_and_host_access_out_of_views(self):
        boundary = check["check_gui_boundary"]
        boundary("page", "import { getUsbResult } from '@/diagnostics/client'", renderer=True)
        for access in ("window.electronAPI", "fetch('/api/beginner/usb')", "useWebsocketAPI()",
                       "from 'solarxr-protocol'", "from 'node:fs'", "from '@/store/app-store'"):
            with self.subTest(access=access), self.assertRaises(ValueError):
                boundary("page", access, renderer=True)
        boundary("entry", "import { diagnosticBridge } from '../diagnostics/bridge'", renderer=False)
        for registration in ("ipcMain.handle('beginner-usb', handler)", "IPC_CHANNELS.BEGINNER_USB",
                             "from '../../dev/diagnostics-device-service'", "from '../../dev/beginner-device-service'",
                             "from '../../dev/test-debug-log'"):
            with self.subTest(registration=registration), self.assertRaises(ValueError):
                boundary("entry", registration, renderer=False)

    def test_hid_boundary_excludes_native_and_server_objects(self):
        boundary = check["check_hid_boundary"]
        boundary("reader", "import dev.slimevr.diagnostics.hid.HidBinding")
        for dependency in ("dev.slimevr.VRServer", "dev.slimevr.tracking.trackers.Tracker",
                           "dev.slimevr.diagnostics.logging.DeepRecording", "org.hid4java.HidDevice",
                           "solarxr_protocol.HardwareInfo"):
            with self.subTest(dependency=dependency), self.assertRaises(ValueError):
                boundary("reader", "import " + dependency)

    def test_serial_boundary_protects_both_sides(self):
        boundary = check["check_serial_boundary"]
        boundary("service", "import dev.slimevr.diagnostics.wire.SmolPairStatus", host=False)
        boundary("host", "import dev.slimevr.serial.SerialPort", host=True)
        for dependency in ("com.fazecast.jSerialComm.SerialPort", "dev.slimevr.serial.SerialHandler",
                           "dev.slimevr.tracking.trackers.hid.HIDCommon", "solarxr_protocol.MessageBundle"):
            with self.subTest(dependency=dependency), self.assertRaises(ValueError):
                boundary("service", "import " + dependency, host=False)
        with self.assertRaises(ValueError):
            boundary("host", "val consoles: ConsoleHub?", host=True)

    def test_append_keeps_wire_numbers(self):
        fields = rpc["union RpcMessage"]
        text = "union RpcMessage { // keep all entries\n" + ",".join(fields) + ",ExtraRequest,}"
        actual = check["declarations"](text)
        check["check_schema"]({"union RpcMessage": fields}, actual)

    def test_upstream_can_use_87_but_diagnostics_cannot_shift(self):
        fields = rpc["union RpcMessage"]
        self.assertEqual(len(fields), 86)
        check["check_schema"](rpc, {**rpc, "union RpcMessage": fields + ["VRCConfigStateChangeResponse"]})
        expected = baseline["diagnostics"]
        key = "union DiagnosticMessage"
        with self.assertRaisesRegex(ValueError, "entry 1"):
            check["check_schema"](expected, {**expected, key: ["ExtraRequest"] + expected[key]})

    def test_cannot_move_private_messages_back_to_solarxr(self):
        rpc_file = (check["SCHEMA"] / "rpc.fbs").read_text("utf-8")
        hardware = (check["SCHEMA"] / "datatypes/hardware_info.fbs").read_text("utf-8")
        private = (check["ROOT"] / "diagnostics-protocol/diagnostics.fbs").read_text("utf-8")
        for invalid in ("table SmolPairRequest {}", "table SerialDeviceUsbInfo {}"):
            with self.assertRaisesRegex(ValueError, "leaked"):
                check["check_protocols"](baseline, rpc_file + invalid, hardware, private)
        with self.assertRaisesRegex(ValueError, "must not depend"):
            check["check_protocols"](baseline, rpc_file, hardware, 'include "rpc.fbs";\n' + private)

    def test_zero_is_not_unknown_channel(self):
        key = "table SmolPairResponse"
        actual = [s.replace("tracker_channel:short=-1", "tracker_channel:short=0") for s in baseline["diagnostics"][key]]
        with self.assertRaisesRegex(ValueError, "tracker_channel"):
            check["check_schema"](baseline["diagnostics"], {**baseline["diagnostics"], key: actual})

    def test_hid_fields_cannot_swap(self):
        expected = baseline["diagnostics"]
        key = "table HidSource"
        fields = expected[key]
        with self.assertRaisesRegex(ValueError, "hid_source_serial"):
            check["check_schema"](expected, {**expected, key: fields[:-2] + fields[-2:][::-1]})

    def test_data_and_upgrade_keys_are_independent(self):
        inputs = [(check["ROOT"] / p).read_text("utf-8") for p in check["IDENTITY_PATHS"]]
        for i in range(len(inputs)):
            changed = inputs.copy()
            changed[i] = changed[i].replace(baseline["identity"]["appId"], "replaced.example")
            with self.subTest(path=i), self.assertRaises(ValueError):
                check["check_identity"](baseline["identity"], *changed)

    def test_equal_counts_cannot_hide_a_missing_case(self):
        with self.assertRaisesRegex(ValueError, "newOld"):
            check["check_cases"](["oldOld", "newOld"], ["oldOld", "oldOld"], "pair")

    def test_skipped_is_not_a_pass(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp) / "server/core/build/test-results/test"
            directory.mkdir(parents=True)
            (directory / "TEST-sample.xml").write_text(
                '<testsuite><testcase name="sample" classname="Demo"><skipped/></testcase></testsuite>',
                encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "did not pass"):
                check["junit"](Path(temp))


if __name__ == "__main__":
    unittest.main()
