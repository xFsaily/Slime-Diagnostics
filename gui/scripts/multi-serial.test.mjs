import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SerialWorkspace,
  exportText,
  timeline,
} from '../src/diagnostics/ui/serial-workspace.ts';
import { Builder, ByteBuffer } from 'flatbuffers';
import { encodeRequest, decodeResponse } from '../build/diagnostics/wire.js';
import {
  DiagnosticMessage,
  DiagnosticFrameT,
  DiagnosticFrame,
  SmolConsoleRequestT,
  SmolConsoleResponseT,
} from '../build/diagnostics/generated/diagnostics_generated.js';

const device = (port, serial, key = port) => ({
  port,
  serial,
  key,
  receiver: port === 'COM27',
  name: port + ' demo',
});
const a = device('COM5', 'S1');
const b = device('COM27', 'S2');
const make = () => {
  const calls = [];
  const hub = new SerialWorkspace(
    (s, action, cmd) => calls.push([s.target.port, action, s.id, cmd]),
    () => {},
    (s) => s
  );
  const add = (d) => {
    const s = hub.open(d, true);
    hub.receive(s.id, d.port, 'open', '', 1);
    return s;
  };
  return { hub, calls, add };
};
test('diagnostics console request and private response survive binary serialization', () => {
  for (const [type, packet] of [
    [
      DiagnosticMessage.SmolConsoleRequest,
      new SmolConsoleRequestT(
        4294967294,
        'COM27',
        'S2',
        'time',
        'send',
        'list'
      ),
    ],
    [
      DiagnosticMessage.SmolConsoleResponse,
      new SmolConsoleResponseT(
        4294967294,
        'COM27',
        'data',
        '串口输出',
        1798203000123
      ),
    ],
  ]) {
    let decoded;
    if (type === DiagnosticMessage.SmolConsoleRequest) {
      const bytes = encodeRequest(type, packet);
      decoded = DiagnosticFrame.getRootAsDiagnosticFrame(new ByteBuffer(bytes)).unpack();
    } else {
      const builder = new Builder(256);
      const frame = new DiagnosticFrameT(1, type, packet);
      DiagnosticFrame.finishDiagnosticFrameBuffer(builder, frame.pack(builder));
      decoded = decodeResponse(builder.asUint8Array());
    }
    assert.equal(decoded.version, 1);
    assert.equal(decoded.messageType, type);
    assert.deepEqual(decoded.message, packet);
  }
});
test('separate TX, millisecond merge order, clear, save and release', () => {
  const { hub, add, calls } = make();
  const x = add(a),
    y = add(b);
  assert.equal(hub.open(a, false), undefined);
  assert.equal(hub.send(x, 'info'), true);
  assert.equal(hub.send(y, 'list'), true);
  assert.equal(hub.send(y, 'info\nreboot'), false);
  hub.receive(x.id, a.port, 'data', 'imu', 130);
  hub.receive(y.id, b.port, 'data', 'peer', 120);
  hub.receive(y.id, a.port, 'data', 'wrong', 190);
  assert.deepEqual(
    timeline([x, y])
      .slice(-2)
      .map((r) => r.text),
    ['peer', 'imu']
  );
  assert.doesNotMatch(exportText([x]), /COM27|wrong/);
  assert.match(exportText([y]), /\.120  \[COM27\]  peer/);
  hub.clear(y);
  assert.equal(y.lines.length, 0);
  assert.equal(x.lines.length, 2);
  hub.remove(x);
  hub.release();
  assert.deepEqual(
    calls.map((c) => c.slice(0, 2)),
    [
      ['COM5', 'open'],
      ['COM27', 'open'],
      ['COM5', 'send'],
      ['COM27', 'send'],
      ['COM5', 'close'],
      ['COM27', 'close'],
    ]
  );
});
test('pause keeps recording, handoff blocks sends, flash does not reopen', () => {
  const { hub, add, calls } = make();
  const s = add(a);
  s.paused = true;
  hub.receive(s.id, a.port, 'data', 'paused-input', 3);
  assert.match(exportText([s]), /paused-input/);
  hub.receive(s.id, a.port, 'suspended', 'pair', 4);
  assert.equal(hub.send(s, 'info'), false);
  hub.receive(s.id, a.port, 'open', '', 5);
  assert.equal(hub.send(s, 'info'), true);
  s.reconnect = true;
  hub.receive(s.id, a.port, 'dfu', '', 6);
  hub.check([device('COM6', 'S1')], true, false);
  assert.equal(s.reconnect, false);
  assert.equal(calls.length, 2);
});
test('same COM with a different board cannot reconnect or consume stale responses', () => {
  const { hub, add, calls } = make();
  const s = add(a);
  const id = s.id;
  hub.receive(id, a.port, 'disconnected', '', 5);
  hub.check([device('COM6', 'S1')], true, false);
  assert.equal(calls.length, 1);
  s.reconnect = true;
  s.draft = 'erase';
  hub.check([a], true, false);
  hub.check([device('COM5', 'S3')], true, false);
  hub.check([device('COM6', 'S1'), device('COM7', 'S1')], true, false);
  hub.check([device('COM6', 'S1')], true, true);
  assert.equal(calls.length, 1);
  hub.check([device('COM6', 'S1')], true, false);
  assert.equal(calls.length, 2);
  assert.equal(s.target.port, 'COM6');
  assert.equal(s.draft, '');
  assert.notEqual(s.id, id);
  hub.receive(id, 'COM5', 'data', 'stale', 6);
  assert.doesNotMatch(exportText([s]), /stale/);
});
test('ports are independent during bursts and memory is capped', () => {
  const { hub, add } = make();
  const x = add(a),
    y = add(b);
  hub.receive(x.id, a.port, 'data', 'line\n'.repeat(6000), 3);
  assert.equal(x.lines.length, 5000);
  hub.receive(x.id, a.port, 'data', ('z'.repeat(8000) + '\n').repeat(100), 4);
  assert.ok(x.size <= 524288);
  assert.equal(y.lines.length, 1);
  hub.check([], false, false);
  assert.equal(x.state, 'disconnected');
  assert.equal(y.state, 'disconnected');
});
