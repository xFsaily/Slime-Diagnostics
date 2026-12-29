import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { TrackerStatus } from 'solarxr-protocol';
import { diagnosticBridge, registerDiagnostics } from '../electron/diagnostics/bridge.ts';
import { desktopServices } from '../electron/diagnostics/services.ts';
import { desktopPort, desktopRendererUrl, observeServer, serverArgs } from '../electron/diagnostics/startup.ts';
import { createDiagnosticClient } from '../src/diagnostics/platform.ts';
import { diagnosticLaunch, diagnosticRoutes } from '../src/diagnostics/routes.ts';
import { SerialDeviceType } from '../build/diagnostics/generated/diagnostics_generated.js';
import { findTrackerReadout, onlineTrackersInCardOrder } from '../build/diagnostics/host/tracker-connection.js';
import {
  compareDeviceCards, compareReceiverGroups, currentPairing, deviceAlias, deviceCardInfo, deviceNameKey, isSmolReceiverCard, selectionKey,
  deviceCardRows, selectReceiver, trackerNames, wirelessReadings,
} from '../build/diagnostics/ui/device-cards.js';

const packaged = 'app://./index.html?port=21112#/beginner-usb';

// Simulate a renderer, restricted preload and main-process services without opening hardware.
function windowBridge(service, developmentUrl) {
  const handlers = new Map();
  const frame = { url: developmentUrl ?? packaged };
  const sender = { mainFrame: frame, isDestroyed: () => false };
  const event = { sender, senderFrame: frame };
  registerDiagnostics((name, handler) => {
    assert.ok(!handlers.has(name));
    handlers.set(name, handler);
  }, () => sender, developmentUrl, service);
  const desktop = diagnosticBridge((channel, ...args) => handlers.get(channel)(event, ...args));
  return { desktop, event, sender, frame, handlers };
}

test('desktop CLI keeps the first packaged flag and skips the development app path', () => {
  const cli = new URL('../electron/main/cli.ts', import.meta.url).href;
  function parse(defaultApp, args) {
    const script = `
      process.defaultApp = ${defaultApp};
      process.argv = ${JSON.stringify(['electron', ...args])};
      const { options } = await import(${JSON.stringify(cli)});
      console.log(JSON.stringify(options));
    `;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', windowsHide: true,
    }));
  }
  assert.equal(parse(false, []).skipServerIfRunning, undefined);
  assert.equal(parse(false, ['--skip-server-if-running']).skipServerIfRunning, true);
  assert.equal(parse(false, ['--path', 'test folder']).path, 'test folder');
  assert.equal(parse(true, ['app', '--skip-server-if-running']).skipServerIfRunning, true);
});

test('diagnostics routes preserve settings, preview and desktop connection options', () => {
  assert.equal(diagnosticRoutes.devices, '/beginner-usb');
  assert.equal(diagnosticRoutes.logsPath, '/settings/tracker-logs');
  assert.deepEqual(diagnosticLaunch(''), {
    usbOnly: false, startAtHome: false, host: 'localhost', port: '21110',
  });
  const url = new URL(desktopRendererUrl());
  assert.equal(url.protocol, 'app:');
  assert.equal(url.pathname, '/index.html');
  const dev = new URL(desktopRendererUrl('http://localhost:5174/?debug=1'));
  assert.equal(dev.origin, 'http://localhost:5174');
  assert.equal(dev.searchParams.get('debug'), '1');
  assert.deepEqual(diagnosticLaunch(url.search), {
    usbOnly: false, startAtHome: true, host: '127.0.0.1', port: String(desktopPort),
  });
  assert.equal(diagnosticLaunch('?usb-only=1').usbOnly, true);
  assert.equal(diagnosticLaunch('?usb-only=0').usbOnly, false);
});

test('cards follow hardware across USB and radio, invalidate stale port reads and separate names', () => {
  const device = {
    name: 'USB Serial Device (COM17)', port: 'COM17', type: SerialDeviceType.HID_TRACKER,
    usbInfo: { serialNumber: 'test-1', arrivedAt: '2025-01-01T12:00Z' },
  };
  const usb = { ...deviceCardInfo(device), hardwareId: 'ABCDEF000001' };
  assert.equal(usb.description, '');
  assert.equal(usb.com, 'COM17');
  assert.equal(selectionKey(usb), selectionKey({ ...usb, wireless: wirelessReadings(), key: 'radio' }));
  device.usbInfo.arrivedAt = '2025-01-01T12:01Z';
  assert.notEqual(usb.attachmentKey, deviceCardInfo(device).attachmentKey);
  const receiver = deviceCardInfo({
    ...device, type: SerialDeviceType.HID_RECEIVER,
    usbInfo: { vendorId: 0x1209, productId: 0x7690, serialNumber: 'test-2' },
  });
  assert.ok(isSmolReceiverCard(receiver));
  assert.equal(selectionKey(receiver), 'COM17');
  const names = new Map([[deviceNameKey(usb.hardwareId, true), 'receiver']]);
  assert.equal(deviceAlias(names, usb.hardwareId, true), 'receiver');
  assert.equal(deviceAlias(names, usb.hardwareId, false, 'tracker'), 'tracker');
  names.set(deviceNameKey(usb.hardwareId.toLowerCase(), false), undefined);
  assert.equal(deviceAlias(names, usb.hardwareId, false, 'stale name'), undefined);
});

test('tracker cards and live rows keep device names across assignment, rename and clear', () => {
  const id = '1234567ABCDE';
  const names = new Map([[deviceNameKey(id, true), 'receiver']]);
  const info = { displayName: 'Tracker ABCDE', bodyPart: 0 };
  const name = (data, address = id) => {
    const { customName, defaultTrackerName } = trackerNames(names, address, data);
    return customName ?? defaultTrackerName;
  };
  assert.equal(name(info), 'Tracker ABCDE');
  assert.equal(name({ ...info, bodyPart: 5 }), 'Tracker ABCDE');
  const live = { ...info, customName: 'live' };
  assert.equal(name(live), 'live');
  const key = deviceNameKey(id, false);
  names.set(key, '我的腰部追踪器测试一二三');
  assert.equal(name(live, id.toLowerCase()), '我的腰部追踪器测试一二三');
  names.set(key, undefined);
  assert.equal(name(live), 'Tracker ABCDE');
  assert.equal(name(null), 'Tracker ABCDE');
  assert.equal(trackerNames(names, undefined, null, 'USB board').defaultTrackerName, 'USB board');
});

test('device cards put USB first and sort custom names naturally within each connection type', () => {
  const cards = [
    { key: 'w1', wireless: {}, hardwareId: '000000000001' },
    { key: 'w2', wireless: {}, customName: '脚 2' },
    { key: 'w10', wireless: {}, customName: '脚 10' },
    { key: 'COM3', customName: '腰 10' },
    { key: 'COM4', customName: '腰 2' },
    { key: 'COM2', defaultTrackerName: 'A', hardwareId: 'B00000000001' },
    { key: 'COM1', customName: '  ', defaultTrackerName: 'Z', hardwareId: '0A0000000002' },
  ];
  const order = () => [...cards].sort(compareDeviceCards).map((d) => d.key);
  const expected = ['COM4', 'COM3', 'COM1', 'COM2', 'w2', 'w10', 'w1'];
  assert.deepEqual(order(), expected);
  cards.reverse();
  assert.deepEqual(order(), expected);
  cards.find((d) => d.key === 'COM3').customName = '腰 1';
  assert.deepEqual(order().slice(0, 2), ['COM3', 'COM4']);
});

test('named receiver groups come first after pending and unpaired, even for saved pairings', () => {
  const groups = [
    { groupOrder: 2, receiverHardwareId: '100000000001', receiverName: '100000000001' },
    { groupOrder: 2, receiverHardwareId: 'F00000000002', receiverCustomName: '接收器 10' },
    { groupOrder: 1 },
    { groupOrder: 2, receiverHardwareId: 'F00000000004', receiverCustomName: '接收器 2', connected: true },
    { groupOrder: 2, receiverHardwareId: 'F00000000003', receiverCustomName: '接收器 2', connected: false },
    { groupOrder: 0 },
  ];
  const order = () => [...groups].sort(compareReceiverGroups).map((g) => g.receiverHardwareId ?? g.groupOrder);
  assert.deepEqual(order(), [0, 1, 'F00000000003', 'F00000000004', 'F00000000002', '100000000001']);
  groups[0].receiverCustomName = '接收器 1';
  assert.equal(order()[2], '100000000001');
  groups[0].receiverCustomName = undefined;
  assert.equal(order().at(-1), '100000000001');
});

test('live table follows receiver groups and card order across renames, pairing changes and timeouts', () => {
  const device = (hardwareIdentifier) => ({
    hardwareInfo: { hardwareIdentifier },
    trackers: [{ status: TrackerStatus.OK, info: { customName: '同名' } }],
  });
  const usb = device('100000000001');
  const radio = device('200000000002');
  const extra = device('300000000003');
  const devices = [extra, usb, radio];
  const cards = [
    { key: 'usb', readout: findTrackerReadout(devices, undefined, '100000000001') },
    { key: 'rf-test' },
    { key: 'radio', wireless: {}, readout: findTrackerReadout(devices, undefined, '200000000002') },
  ];
  const statuses = new Map([
    ['usb', { groupKey: 'A', groupOrder: 2, receiverHardwareId: 'A' }],
    ['radio', { groupKey: 'B', groupOrder: 2, receiverHardwareId: 'B', receiverCustomName: '普通接收器' }],
    ['rf-test', { groupKey: 'unknown', groupOrder: 0 }],
  ]);
  function check(expectedCards, expectedLive) {
    const ordered = deviceCardRows(cards, statuses).flatMap((row) => row.devices);
    assert.deepEqual(ordered.map((card) => card.key), expectedCards);
    const live = onlineTrackersInCardOrder(devices, ordered);
    assert.deepEqual(live.map(({ device }) => device), expectedLive);
  }
  check(['rf-test', 'radio', 'usb'], [radio, usb, extra]);
  statuses.get('radio').receiverCustomName = undefined;
  check(['rf-test', 'usb', 'radio'], [usb, radio, extra]);
  statuses.set('usb', statuses.get('radio'));
  check(['rf-test', 'usb', 'radio'], [usb, radio, extra]);
  usb.trackers[0].status = TrackerStatus.TIMED_OUT;
  check(['rf-test', 'usb', 'radio'], [radio, extra]);
  assert.deepEqual(devices, [extra, usb, radio]);
});

test('live table keeps online sensors together and ignores repeated or stale card references', () => {
  const a = { trackers: [{ status: TrackerStatus.OK }] };
  const b = { trackers: [
    { status: TrackerStatus.OK }, { status: TrackerStatus.DISCONNECTED }, { status: TrackerStatus.OK },
  ] };
  const cards = [b, a, b, { ...a }].map((device) => ({ readout: { device } }));
  const live = onlineTrackersInCardOrder([a, b], cards);
  assert.deepEqual(live.map(({ tracker }) => b.trackers.indexOf(tracker)), [0, 2, -1]);
  assert.equal(live[2].tracker, a.trackers[0]);
});

test('device cards break name ties by hardware ID and fall back to USB identity then port', () => {
  const cards = [
    { key: 'COM10' },
    { key: 'COM2' },
    { key: 'COM4', usbSerialNumber: 'F000' },
    { key: 'COM8', usbSerialNumber: 'A000' },
    { key: 'COM3', hardwareId: '11A000000003', customName: 'Ankle' },
    { key: 'COM7', hardwareId: '1a0000000002', customName: ' ankle ' },
    { key: 'COM5', hardwareId: '000000000001' },
  ];
  assert.deepEqual(cards.sort(compareDeviceCards).map((d) => d.key),
    ['COM3', 'COM7', 'COM5', 'COM8', 'COM4', 'COM2', 'COM10']);
});

test('wireless cards and receiver rows keep real zeroes and omit absent readings', () => {
  assert.deepEqual(wirelessReadings({ batteryPctEstimate: 0, rssi: -93 }),
    { battery: 0, charging: false, rssi: -93 });
  assert.deepEqual(wirelessReadings({ batteryPctEstimate: 62.8, rssi: -59, batteryVoltage: 4.6 }),
    { battery: 63, charging: true, rssi: -59 });
  for (const status of [null, {}, { batteryPctEstimate: -1, rssi: 0 },
    { batteryPctEstimate: 101, rssi: 1 }, { batteryPctEstimate: NaN, rssi: -Infinity }]) {
    assert.deepEqual(wirelessReadings(status),
      { battery: undefined, charging: false, rssi: undefined });
  }
});

test('current pairing matches the receiver by identity and follows renames and port changes', () => {
  const a = { port: 'COM7', serial: 'rx1', hardwareId: 'AABBCCDDEEFF', customName: 'Old' };
  const b = { port: 'COM9', serial: 'RX2', hardwareId: '112233445566' };
  const names = new Map([[deviceNameKey(a.hardwareId, true), 'Desk']]);
  const connected = currentPairing(a.hardwareId, 'RX1', [b, a], names);
  assert.equal(connected.state, 'connected');
  assert.equal(connected.receiver.customName, 'Desk');
  assert.equal(connected.receiver.port, a.port);
  assert.equal(connected.receiver.hardwareId, a.hardwareId);
  const saved = currentPairing(a.hardwareId, undefined, [{ ...b, port: a.port }], names);
  assert.equal(saved.state, 'saved');
  assert.equal(saved.receiver.port, undefined);
  assert.equal(saved.receiver.customName, 'Desk');
  assert.equal(saved.receiver.hardwareId, a.hardwareId);
  const moved = currentPairing(a.hardwareId, undefined, [{ ...a, port: 'COM23' }], names);
  assert.equal(moved.receiver.port, 'COM23');
});

test('current pairing distinguishes unknown, unpaired and stale wireless reports', () => {
  const a = { port: 'COM7', serial: 'RX1', hardwareId: 'AABBCCDDEEFF' };
  const b = { port: 'COM9', serial: 'RX2', hardwareId: '112233445566' };
  const names = new Map();
  assert.equal(currentPairing(undefined, undefined, [a], names).state, 'unknown');
  assert.equal(currentPairing('', undefined, [a], names).state, 'unpaired');
  assert.equal(currentPairing(undefined, 'RX1', [a], names).state, 'connected');
  const changed = currentPairing(b.hardwareId, 'RX1', [a, b], names);
  assert.equal(changed.state, 'saved');
  assert.equal(changed.receiver.hardwareId, b.hardwareId);
  assert.equal(changed.otherSource.hardwareId, a.hardwareId);
  const confirmed = currentPairing(b.hardwareId, 'RX2', [a, b], names);
  assert.equal(confirmed.state, 'connected');
  assert.equal(confirmed.otherSource, undefined);
});

test('pairing suggests a single receiver and never retargets an explicit choice', () => {
  const a = { port: 'COM9', serial: 'A', customName: 'Station' };
  const b = { port: 'COM10', serial: 'B', customName: 'Station' };
  assert.equal(selectReceiver([]), undefined);
  assert.equal(selectReceiver([a]), a);
  assert.equal(selectReceiver([a, b]), undefined);
  assert.equal(selectReceiver([b, a], a), a);
  assert.equal(selectReceiver([{ ...a, customName: 'New' }], a).customName, 'New');
  assert.equal(selectReceiver([a], b), undefined);
  assert.equal(selectReceiver([{ ...b, port: a.port }], a), undefined);
  assert.equal(selectReceiver([{ ...a, port: b.port }], a), undefined);
});

test('desktop only exposes legacy named diagnostics to the live top-level window', async () => {
  let reads = 0;
  const service = { beginnerUsb: async () => ++reads };
  const { desktop, handlers, event, frame, sender } = windowBridge(service);
  assert.equal(Object.keys(desktop).length, 11);
  assert.equal(desktop.invoke, undefined);
  assert.deepEqual([...handlers.keys()].sort(), [
    'usb', 'prepare-uf2', 'write-uf2', 'diagnostic-event', 'diagnostic-export',
    'tracker-retention', 'tracker-monitoring', 'deep-capture', 'deep-storage',
    'deep-export', 'tracker-log-storage',
  ].map((s) => 'beginner-' + s).sort());
  assert.equal(await desktop.beginnerUsb(), 1);
  for (const candidate of [null, { ...frame }]) {
    event.senderFrame = candidate;
    for (const handler of handlers.values()) await assert.rejects(handler(event), /Unavailable/);
  }
  event.senderFrame = frame;
  event.sender = { ...sender };
  await assert.rejects(desktop.beginnerUsb(), /Unavailable/);
  event.sender = sender;
  for (frame.url of ['app://./bad.html', 'app://other/index.html', 'https://./index.html']) {
    await assert.rejects(desktop.beginnerUsb(), /Unavailable/);
  }
  frame.url = packaged;
  sender.isDestroyed = () => true;
  await assert.rejects(desktop.beginnerUsb(), /Unavailable/);
  const dev = windowBridge(service, 'http://localhost:5174');
  dev.frame.url = 'http://localhost:5174/?start=home#/beginner-usb';
  assert.equal(await dev.desktop.beginnerUsb(), 2);
  dev.frame.url = 'http://localhost:5175/';
  await assert.rejects(dev.desktop.beginnerUsb(), /Unavailable/);
  assert.equal(reads, 2);
});

test('desktop validates USB and UF2 payloads and never retries failed writes over HTTP', async () => {
  const calls = [];
  const devices = {
    checkUsb: async (port) => ({ ports: [port] }),
    async prepareUf2(port, serial, read) {
      calls.push([port, serial, ...await read()]);
      return { status: 200, body: { token: 'prepared' } };
    },
    async writeUf2(token) {
      calls.push(token);
      return { status: 409, body: { error: 'busy' } };
    },
  };
  const { desktop } = windowBridge(desktopServices(devices, {}, 3));
  const client = createDiagnosticClient({ desktop, fetch: () => assert.fail('unexpected HTTP') });
  assert.deepEqual(await client.getUsbResult('COM9'), { ports: ['COM9'] });
  await assert.rejects(desktop.beginnerUsb({}), /Invalid COM port/);
  for (const image of [[], new Uint8Array(), new Uint8Array(4)]) {
    assert.equal((await desktop.beginnerPrepareUf2('COM9', 'test', image)).status, 400);
  }
  assert.equal((await desktop.beginnerPrepareUf2(null, 'test', new Uint8Array(1))).status, 400);
  await assert.rejects(client.postUf2('prepare', {}), /format/);
  const token = await client.postUf2('prepare', { port: 'COM9', serial: 'test' },
    new File([new Uint8Array([1, 2, 3])], 'sample.uf2'));
  await assert.rejects(client.postUf2('write', token), /busy/);
  assert.deepEqual(calls, [['COM9', 'test', 1, 2, 3], 'prepared']);
});

test('desktop flushes events and keeps normal and deep exports separate without overwrites', async (t) => {
  const parent = resolve(tmpdir());
  const dir = await mkdtemp(join(parent, 'diagnostic-bridge-'));
  t.after(async () => {
    assert.equal(dirname(resolve(dir)), parent);
    await rm(dir, { recursive: true, force: true });
  });
  const staged = join(dir, 'staged');
  await writeFile(staged, 'ordinary');
  const records = [];
  const revealed = [];
  const logs = {
    async record({ event }) {
      if (event === 'missed') throw new Error('offline');
      records.push(event);
    },
    trackerMonitoring: async (enabled) => enabled,
    trackerRetention: async (days) => days,
    trackerLogStorage: async (action) => 'tracker-' + action,
    deepCapture: async (action) => 'capture-' + action,
    deepStorage: async (action) => 'deep-' + action,
    async withArchive(save) {
      assert.deepEqual(records, ['first', 'last']);
      return save(staged, 'ordinary.zip', false);
    },
    withDeepArchive: (save) => save('deep.zip', 2, (async function* () {
      yield Buffer.from('deep');
    })()),
  };
  const { desktop } = windowBridge(desktopServices({}, logs, 1, () => dir,
    (file) => revealed.push(file)));
  const client = createDiagnosticClient({ desktop });
  assert.equal(await client.trackerMonitoring(false), false);
  assert.equal(await client.trackerRetention(7), 7);
  assert.equal(await client.trackerLogStorage('usage'), 'tracker-usage');
  assert.equal(await client.deepCapture('stop'), 'capture-stop');
  assert.equal(await client.deepStorage('clear'), 'deep-clear');
  for (const event of ['first', 'missed', 'last']) client.diagnostic(event);
  assert.deepEqual(await client.exportDiagnostics(), { name: 'ordinary.zip', partial: true });
  assert.deepEqual(await client.exportDeepLogs(), { name: 'deep.zip', files: 2 });
  await assert.rejects(client.exportDiagnostics(), { code: 'EEXIST' });
  await assert.rejects(client.exportDeepLogs(), { code: 'EEXIST' });
  assert.deepEqual(revealed, [join(dir, 'ordinary.zip'), join(dir, 'deep.zip')]);
  assert.equal(await readFile(revealed[0], 'utf8'), 'ordinary');
  assert.equal(await readFile(revealed[1], 'utf8'), 'deep');
});

test('browser preview keeps local USB, firmware and diagnostic transports independent of Electron', async () => {
  const calls = [];
  const downloads = [];
  const client = createDiagnosticClient({
    async fetch(url, init) {
      assert.ok(url.startsWith('/api/beginner/'));
      const path = url.slice('/api/beginner/'.length);
      calls.push(path);
      if (path === 'usb?port=COM7') return Response.json({ ports: ['COM7'] });
      if (path.startsWith('uf2/prepare')) {
        assert.equal(init.headers['Content-Type'], 'application/octet-stream');
        assert.equal(await init.body.text(), 'mock');
        return Response.json({ token: 'stub' });
      }
      if (path === 'uf2/write?token=stub') return Response.json({ drive: 'mock' });
      if (path === 'uf2/write?token=expired') return Response.json({ error: 'identity' }, { status: 400 });
      const action = path.replace('diagnostics/', '');
      if (action === 'export' || action === 'deep-export') return new Response(action, {
        headers: {
          'Content-Type': 'application/zip', 'X-Deep-Files': '3', 'X-Partial': '0',
          'Content-Disposition': 'attachment; filename="' + action + '.zip"',
        },
      });
      return Response.json(JSON.parse(init.body));
    },
    async saveDownload(response, name) { downloads.push([name, await response.text()]); },
    async saveStream(response, name) { downloads.push([name, await response.text()]); },
  });
  assert.deepEqual(await client.getUsbResult('COM7'), { ports: ['COM7'] });
  const prepared = await client.postUf2('prepare', { port: 'COM7', serial: 'A+B' },
    new File(['mock'], 'mock.uf2'));
  assert.equal(calls[1], 'uf2/prepare?port=COM7&serial=A%2BB');
  assert.deepEqual(await client.postUf2('write', prepared), { drive: 'mock' });
  await assert.rejects(client.postUf2('write', { token: 'expired' }), /identity/);
  assert.equal(await client.trackerMonitoring(true), true);
  assert.equal(await client.trackerRetention(7), 7);
  assert.equal((await client.trackerLogStorage('clear')).action, 'clear');
  assert.equal((await client.deepCapture('status')).action, 'status');
  assert.equal((await client.deepStorage('usage')).action, 'usage');
  client.diagnostic('mock.event');
  assert.deepEqual(await client.exportDiagnostics(), { name: 'export.zip', partial: false });
  assert.deepEqual(await client.exportDeepLogs(), { name: 'deep-export.zip', files: 3 });
  assert.deepEqual(calls.slice(4), ['monitoring', 'retention', 'tracker-storage', 'deep-capture',
    'deep-storage', 'event', 'export', 'deep-export'].map((s) => 'diagnostics/' + s));
  assert.deepEqual(downloads, [['export.zip', 'export'], ['deep-export.zip', 'deep-export']]);
});

function javaStub(quitting) {
  const process = Object.assign(new EventEmitter(), {
    pid: 42, exitCode: null, signalCode: null, stdout: new EventEmitter(),
    stderr: new EventEmitter(), stdin: new EventEmitter(),
  });
  const output = [], input = [], errors = [], exits = [];
  process.stdin.end = (line) => input.push(line);
  const server = observeServer(process, {
    send: (message) => output.push(message), quitting: () => quitting,
    fail: (reason) => errors.push(reason), exited: (code) => exits.push(code),
  });
  return { process, server, output, input, errors, exits };
}

test('desktop launcher preserves Java arguments and shuts down only once', async () => {
  const args = serverArgs('app path/server.jar', 'local data', 'temp dir',
    { install: true, steam: true, noUdev: true });
  assert.deepEqual(args, ['-Xmx128M', '-Dslimevr.desktop.exitOnStdinClose=true', '-Dslimevr.dataDir=local data',
    '-Djava.io.tmpdir=temp dir', '-Djna.tmpdir=temp dir',
    '-Dslimevr.websocket.bind=127.0.0.1', '-Dslimevr.websocket.port=21112',
    '-jar', 'app path/server.jar', '--steam', '--install', '--no-udev', 'run']);
  const stub = javaStub(true);
  stub.process.stdout.emit('data', Buffer.from('ok'));
  stub.server.close();
  stub.server.close();
  stub.process.emit('close', 0, null);
  await stub.server.waitForExit();
  assert.deepEqual(stub.input, ['exit\n']);
  assert.deepEqual(stub.output, [{ message: 'ok', type: 'stdout' }]);
  assert.deepEqual(stub.errors, []);
  assert.deepEqual(stub.exits, [0]);
});

test('Java launch error followed by close produces one notification and resolves waiters', async () => {
  const stub = javaStub(false);
  stub.process.stderr.emit('data', Buffer.from('private output'));
  stub.process.emit('error', Object.assign(new Error('failed'), { code: 'ENOENT' }));
  stub.process.emit('close', -1, null);
  await stub.server.waitForExit();
  assert.equal(stub.errors.length, 1);
  assert.doesNotMatch(stub.errors[0], /private output/);
  assert.deepEqual(stub.exits, [-1]);
});
