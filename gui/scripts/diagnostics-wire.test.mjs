import assert from 'node:assert/strict';
import test from 'node:test';
import { Builder, ByteBuffer } from 'flatbuffers';
import { RpcMessage } from 'solarxr-protocol';
import * as P from '../build/diagnostics/generated/diagnostics_generated.js';
import {
  decodeResponse,
  diagnosticLink,
  encodeRequest,
  hello,
} from '../build/diagnostics/wire.js';
import { attachHidSources, findWirelessTrackers } from '../build/diagnostics/host/tracker-connection.js';

const M = P.DiagnosticMessage;

function frame(type, packet, version = 1) {
  const builder = new Builder(128);
  const message = new P.DiagnosticFrameT(version, type, packet);
  P.DiagnosticFrame.finishDiagnosticFrameBuffer(builder, message.pack(builder));
  return builder.asUint8Array();
}

function connect() {
  const events = new EventTarget();
  const sent = [];
  const states = [];
  const socket = {
    readyState: 1,
    send: (wire) => sent.push(wire),
    close: () => (socket.readyState = 3),
  };
  const link = diagnosticLink(socket, events, (state) => states.push(state));
  return { events, sent, states, socket, link };
}

test('diagnostics uses its own IDs and all 15 variants round-trip', () => {
  const types = Object.keys(M).filter((key) => M[key] > 0);
  assert.equal(types.length, 15);
  assert.equal(M.SmolPairRequest, 8);
  assert.equal(RpcMessage.SmolPairRequest, undefined);
  assert.equal(RpcMessage[94], undefined);
  for (const name of types) {
    const type = M[name];
    const data = new P[name + 'T']();
    if (name.endsWith('Request')) {
      const bytes = encodeRequest(type, data);
      const decoded = P.DiagnosticFrame.getRootAsDiagnosticFrame(new ByteBuffer(bytes)).unpack();
      assert.equal(decoded.messageType, type);
      assert.deepEqual(decoded.message, data);
      assert.equal(decodeResponse(bytes), null);
    } else {
      assert.throws(() => encodeRequest(type, data));
      const decoded = decodeResponse(frame(type, data));
      assert.equal(decoded.messageType, type);
      assert.deepEqual(decoded.message, data);
    }
  }
});

test('pairing produces the request decoded by the JVM fixture', () => {
  const packet = new P.SmolPairRequestT(777, 'COM1', 'A', 'COM2', 'B');
  const bytes = encodeRequest(M.SmolPairRequest, packet);
  assert.equal(
    Buffer.from(bytes).toString('hex'),
    '140000005344473100000a000e000c000b0004000a000000180000000000000801000e001800140010000c0008000400' +
      '0e0000001400000018000000200000002400000009030000010000004200000004000000434f4d3200000000010000004100000004000000434f4d3100000000'
  );
});

test('old and incompatible servers receive zero commands before or after rejection', () => {
  for (const greeting of ['slime-diagnostics/2', new ArrayBuffer(24), '']) {
    const { socket, link, sent, states } = connect();
    const command = () => link.send(M.SmolConsoleRequest, new P.SmolConsoleRequestT());
    assert.equal(command(), false);
    socket.onmessage({ data: greeting });
    assert.equal(command(), false);
    assert.deepEqual(states, ['incompatible']);
    assert.equal(sent.length, 0);
    assert.equal(socket.readyState, 3);
  }
});

test('negotiated socket delivers only matching responses and rejects version drift', () => {
  const { socket, link, sent, states, events } = connect();
  const delivered = [];
  events.addEventListener('SmolPairResponse', (event) => delivered.push(event.detail));
  socket.onmessage({ data: hello });
  assert.ok(link.send(M.SmolPairRequest, new P.SmolPairRequestT(17, 'COM1', 'A', 'COM2', 'B')));
  assert.equal(sent.length, 1);
  const response = new P.SmolPairResponseT();
  response.trackerChannel = 0;
  response.receiverChannel = -1;
  response.slotConflict = true;
  const send = socket.onmessage;
  for (const version of [1, 2, 1]) {
    const packet = frame(M.SmolPairResponse, response, version);
    send({ data: packet.slice().buffer });
  }
  assert.deepEqual(delivered, [response]);
  assert.deepEqual(states, ['ready', 'incompatible']);
  assert.equal(link.send(M.SerialDevicesRequest, new P.SerialDevicesRequestT()), false);
});

test('three and six placement flags and session ownership survive diagnostics encoding', () => {
  const { link, socket, sent, states } = connect();
  socket.onmessage({ data: hello });
  for (const short of [true, false, true]) {
    const data = new P.SmolRfTestRequestT(123, 'COM3', 'COM4', 'AA', 'BB', false, true, short);
    assert.ok(link.send(M.SmolRfTestRequest, data));
    const decoded = P.DiagnosticFrame.getRootAsDiagnosticFrame(new ByteBuffer(sent.at(-1)));
    assert.deepEqual(decoded.unpack().message, data);
  }
  link.close();
  assert.equal(link.send(M.SmolRfTestStopRequest, new P.SmolRfTestStopRequestT(123)), false);
  assert.deepEqual(states, ['ready', 'closed']);
  assert.equal(sent.length, 3);
});

test('USB details and HID slot zero join only the matching device without mutating SolarXR', () => {
  const usb = new P.SerialDeviceUsbInfoT();
  usb.serialNumber = 'USB-A';
  usb.driverProblem = 0;
  const port = new P.SerialDeviceT('COM3', 'Receiver', P.SerialDeviceType.HID_RECEIVER, usb);
  const hardwareIdentifier = 'AABBCCDDEEFF';
  const source = new P.HidSourceT(42, hardwareIdentifier, 'USB-A', 0);
  const response = new P.SerialDevicesResponseT([port], [source]);
  const packet = decodeResponse(frame(M.SerialDevicesResponse, response)).message;
  assert.deepEqual(packet, response);
  const device = { id: { id: 42 }, hardwareInfo: { hardwareIdentifier }, trackers: [] };
  const [joined, swapped, elsewhere] = attachHidSources(
    [device, { ...device, hardwareInfo: { hardwareIdentifier: '001122334455' } },
      { ...device, id: { id: 43 } }],
    packet.sources
  );
  assert.equal(joined.hidSource.hidTrackerId, 0);
  assert.equal(swapped.hidSource, undefined);
  assert.equal(elsewhere.hidSource, undefined);
  assert.equal(device.hidSource, undefined);
  assert.equal(findWirelessTrackers([joined], new Set(['USB-A'])).size, 0);
});
