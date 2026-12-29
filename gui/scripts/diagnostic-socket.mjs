// Uses a temporary loopback bridge and the compiled renderer codec. No hardware required.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { Builder, ByteBuffer } from 'flatbuffers';
import {
  MessageBundle, MessageBundleT, RpcMessage, RpcMessageHeaderT, SerialDevicesRequestT,
} from 'solarxr-protocol';
import { diagnosticLink, diagnosticsPath, encodeRequest } from '../build/diagnostics/wire.js';
import { DiagnosticMessage as M, SmolPairRequestT, SmolPairStatus } from '../build/diagnostics/generated/diagnostics_generated.js';

const [java, jar, source] = process.argv.slice(2);
const jvm = spawn(java, ['--source', '17', '-cp', jar, source], {
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
});
const exit = once(jvm, 'exit');
jvm.stdin.on('error', (error) => {
  if (error.code !== 'EPIPE') throw error;
});
const timeout = setTimeout(() => jvm.kill(), 35000);
const clients = [];
try {
  let port;
  for await (const line of createInterface({ input: jvm.stdout })) {
    if (line.startsWith('DIAGNOSTICS_TEST_PORT=')) {
      port = Number(line.split('=')[1]);
      break;
    }
  }
  assert.ok(port, 'The isolated bridge did not start');
  function socket(path) {
    const client = new WebSocket('ws://127.0.0.1:' + port + path);
    client.binaryType = 'arraybuffer';
    clients.push(client);
    return client;
  }
  const events = new EventTarget();
  const ready = Promise.withResolvers();
  const debug = socket(diagnosticsPath);
  const link = diagnosticLink(debug, events, (state) => {
    if (state === 'ready') ready.resolve();
    else ready.reject(new Error(state));
  });
  const normal = socket('/');
  const normalReady = once(normal, 'open');
  await Promise.all([ready.promise, normalReady]);

  const ordinary = Promise.withResolvers();
  normal.onmessage = ({ data }) => {
    if (typeof data === 'string') return; // Legacy VR bridge configuration.
    const bytes = new ByteBuffer(new Uint8Array(data));
    const bundle = MessageBundle.getRootAsMessageBundle(bytes).unpack();
    if (bundle.rpcMsgs.some((h) => h.messageType === RpcMessage.SerialDevicesResponse))
      ordinary.resolve();
  };
  const request = (type) => {
    const builder = new Builder(128);
    const msg = new MessageBundleT();
    const header = new RpcMessageHeaderT();
    header.messageType = type;
    header.message = new SerialDevicesRequestT();
    msg.rpcMsgs = [header];
    builder.finish(msg.pack(builder));
    normal.send(builder.asUint8Array());
  };
  // A pre-split ID must not activate diagnostics or interrupt normal RPCs.
  request(94);
  request(RpcMessage.SerialDevicesRequest);
  const statuses = [];
  const paired = Promise.withResolvers();
  events.addEventListener('SmolPairResponse', ({ detail }) => {
    assert.equal(detail.requestId, 777);
    statuses.push(detail.status);
    if (detail.status !== SmolPairStatus.IN_PROGRESS) paired.resolve();
  });
  const pair = new SmolPairRequestT(777, 'COM1', 'A', 'COM2', 'B');
  assert.ok(link.send(M.SmolPairRequest, pair));
  await Promise.race([
    Promise.all([paired.promise, ordinary.promise]),
    exit.then(() => { throw new Error('Loopback test timed out'); }),
  ]);
  assert.deepEqual(statuses, [SmolPairStatus.IN_PROGRESS, SmolPairStatus.UNSUPPORTED]);

  const closed = once(normal, 'close');
  normal.send(encodeRequest(M.SmolPairRequest, pair));
  assert.equal((await closed)[0].code, 1002);
  link.close();
  console.log('OK  Independent WebSocket handshake, SolarXR, private pairing and wrong-path rejection');
} finally {
  for (const client of clients) client.close();
  if (!jvm.killed && jvm.exitCode === null) jvm.stdin.end('\n');
  const [code] = await exit;
  clearTimeout(timeout);
  assert.equal(code, 0, 'Isolated bridge failed');
}
