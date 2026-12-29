import assert from 'node:assert/strict';
import test from 'node:test';
import { TrackerStatus } from 'solarxr-protocol';
import {
  firmwareImuModel,
  magnetometerInfo,
  isRfTestFirmware,
  trackerCardProduct,
  parseFirmwareReadout,
  radioChannel,
  formatChannel,
} from '../src/diagnostics/firmware-info.ts';
import {
  findTrackerReadout,
  findWirelessTrackers,
  receiverPairings,
  trackerMotionSource,
} from '../build/diagnostics/host/tracker-connection.js';

const a = '1010101010AA';
const b = '2020202020BB';
const c = '3030303030CC';
const receiver = 'REC1';
function report(
  hardwareIdentifier,
  hidSourceSerial,
  status = TrackerStatus.OK
) {
  return {
    hardwareInfo: { hardwareIdentifier },
    hidSource: { hidSourceSerial },
    hardwareStatus: { rssi: -45, batteryPctEstimate: 79 },
    trackers: [{ status, info: { customName: 'ankle' } }],
  };
}
function list(addresses, devices, serial = receiver) {
  const live = findWirelessTrackers(devices, new Set([receiver, 'REC2']));
  return receiverPairings(addresses, serial, live);
}
test('card motion follows the live pose source even for identical names and USB power', () => {
  const usb = report(a, 'USB1', TrackerStatus.TIMED_OUT);
  const radio = report(a, receiver);
  const other = report(b, receiver);
  for (const [id, device] of [usb, radio, other].entries()) {
    device.id = { id };
    device.trackers[0].trackerId = { trackerNum: 0 };
    device.trackers[0].rotation = { x: 0, y: 0, z: 0, w: 1 };
  }
  const devices = [other, usb, radio];
  const source = () => trackerMotionSource(findTrackerReadout(devices, 'USB1', a, receiver));
  const first = source();
  assert.equal(first.tracker, radio.trackers[0]);
  const wireless = findWirelessTrackers(devices, new Set([receiver]));
  assert.equal(trackerMotionSource(wireless.get(b)).tracker, other.trackers[0]);
  usb.trackers[0].status = TrackerStatus.OK;
  radio.trackers[0].status = TrackerStatus.TIMED_OUT;
  assert.equal(source().tracker, usb.trackers[0]);
  assert.notEqual(first.key, source().key);
  usb.trackers[0].rotation = null;
  assert.equal(source(), undefined);
  usb.trackers[0].status = TrackerStatus.TIMED_OUT;
  assert.equal(source(), undefined);
});

test('missing list, unsupported list and confirmed empty list remain distinct', () => {
  const info = '> info\nDevice address: 998877665544\n';
  for (const text of [info, info + '> list\nUnknown command']) {
    assert.equal(list(parseFirmwareReadout(text).pairedDevices, []), undefined);
  }
  const empty = parseFirmwareReadout(info + '> list\nStored devices:\n');
  assert.deepEqual(list(empty.pairedDevices, []), { rows: [], onlineCount: 0 });
});
test('filters invalid, zero and duplicate slots and normalizes addresses', () => {
  const raw =
    '> list\r\nStored devices:\r\n000000000000\r\n' +
    a.toLowerCase() +
    '\r\n' +
    a +
    '\r\n' +
    b +
    '\r\nInvalid slot';
  const { rows, onlineCount } = list(parseFirmwareReadout(raw).pairedDevices, [
    report(a, 'rec1'),
    report(a, 'REC1'),
  ]);
  assert.equal(onlineCount, 1);
  assert.deepEqual(
    rows.map((r) => r.hardwareId),
    [a, b]
  );
});
test('only counts saved trackers reporting through this receiver', () => {
  const devices = [report(a, 'USB'), report(b, 'REC2'), report(c, 'REC1')];
  assert.equal(list([a, b], devices).onlineCount, 0);
  assert.equal(list([a, b], devices, 'rec2').onlineCount, 1);
  assert.equal(list([a, b], devices, '').onlineCount, undefined);
});
test('online trackers sort first in slot order and drop stale signal and battery on timeout', () => {
  const devices = [
    report(c, receiver),
    report(b, receiver),
    report(a, receiver, TrackerStatus.DISCONNECTED),
  ];
  const before = list([a, b, c], devices);
  assert.deepEqual(
    before.rows.map((r) => r.hardwareId),
    [b, c, a]
  );
  assert.equal(before.onlineCount, 2);
  assert.equal(before.rows[0].live.device.hardwareStatus.rssi, -45);
  assert.equal(
    before.rows[0].live.device.hardwareStatus.batteryPctEstimate,
    79
  );
  devices[1].trackers[0].status = TrackerStatus.TIMED_OUT;
  const after = list([a, b, c], devices);
  assert.deepEqual(
    after.rows.map((r) => r.hardwareId),
    [c, a, b]
  );
  assert.equal(after.onlineCount, 1);
  assert.equal(after.rows[2].live, undefined);
});
test('computed trackers and trackers with no status do not inflate the count', () => {
  const computed = report(a, receiver);
  computed.trackers[0].info.isComputed = true;
  assert.equal(
    list([a, b], [computed, report(b, receiver, TrackerStatus.NONE)])
      .onlineCount,
    0
  );
});

test('radio readouts keep zero, units and explicit RF settings', () => {
  const parse = (text) => radioChannel(parseFirmwareReadout(text));
  assert.equal(parse('Channel frequency: 2400'), 0);
  assert.equal(parse('Channel frequency: 2484 MHz'), 84);
  assert.equal(parse('Channel frequency: 2400mhz'), 0);
  assert.equal(parse('RF Channel: 84 (custom)\nChannel frequency: 2400'), 84);
  assert.equal(parse('RF Channel: 0 (default)'), 0);
  for (const bad of ['2399', '2501', '2400x', '2440.50']) {
    assert.equal(parse('Channel frequency: ' + bad), undefined);
  }
  assert.equal(formatChannel(0), '0 (2400 MHz)');
  assert.equal(formatChannel(84), '84 (2484 MHz)');
});

test('new tracker info keeps bootloader, address, version and split build lines', () => {
  const raw = [
    '> info',
    'SlimeVR-Tracker-nRF 0.1.3+3',
    'Commit: abcdef12-dirty',
    'Build: 2026-12-23 19:23:50',
    'Target: promicro_uf2/nrf52840/default_i2c',
    '\x1b[32mBootloader: UF2 Bootloader 0.11.0\x1b[0m',
    'IMU: ICM-45686',
    'Address: 0x1234',
    'Device address : 123456789abc',
    'Channel frequency: 2400',
    '> uptime',
    'Uptime: 1.00:10:18.001,000',
  ].join('\r');
  const info = parseFirmwareReadout(raw);
  assert.equal(info.bootloader, 'UF2 Bootloader 0.11.0');
  assert.equal(info.commit, 'abcdef12-dirty');
  assert.equal(info.buildTime, '2026-12-23 19:23:50');
  assert.equal(info.firmware, 'SlimeVR-Tracker-nRF 0.1.3+3');
  assert.equal(info.deviceAddress, '123456789abc');
  assert.equal(radioChannel(info), 0);
  assert.equal(info.uptime, '24:10:18');
  assert.equal(info.rawOutput, raw);
});
test('only the reported RF test firmware hides tracker controls', () => {
  for (const address of ['', '\nDevice address: 123456789ABC']) {
    const fields = parseFirmwareReadout(
      'SlimeVR-SuperMini-RF-Test 0.3.2+Sailwindy.Universal\nIMU: None' + address
    );
    assert.equal(isRfTestFirmware(fields), true);
  }
  for (const raw of [
    'SlimeVR-Tracker-nRF 0.3.0-test+Sailwindy\nIMU: None',
    'SlimeVR-Tracker-nRF-Receiver 0.6.9+0',
    'Board: SuperMini-RF-Test\nIMU: None',
    '',
  ]) {
    assert.equal(isRfTestFirmware(parseFirmwareReadout(raw)), false);
  }
});

test('RF board names follow the current firmware even when Windows retains the previous USB product', () => {
  const product = 'SlimeVR SuperMini RF Test';
  const tracker = 'SlimeNRF Tracker ProMicro';
  for (const version of ['0.3.1', '0.3.2+Sailwindy.Universal']) {
    const fields = parseFirmwareReadout('SlimeVR-SuperMini-RF-Test ' + version + '\nIMU: None');
    for (const usb of [undefined, tracker, product]) {
      assert.deepEqual(trackerCardProduct(fields, usb), { rfTest: true, fixedName: true, name: product });
    }
  }
  // USB alone can suggest a title but must not disable normal tracker operations.
  assert.deepEqual(trackerCardProduct(null, product), { rfTest: false, fixedName: true, name: product });
  assert.deepEqual(trackerCardProduct(null, tracker), { rfTest: false, fixedName: false, name: tracker });
  const restored = parseFirmwareReadout('SlimeVR-Tracker-nRF 0.3.0-test+Sailwindy');
  assert.deepEqual(trackerCardProduct(restored, product), { rfTest: false, fixedName: false, name: undefined });
  assert.deepEqual(trackerCardProduct(restored, tracker), { rfTest: false, fixedName: false, name: tracker });
});

test('the serial IMU fallback keeps model names and excludes missing readings', () => {
  assert.equal(firmwareImuModel({ imu: ' ICM-45686-P | SPI ' }), 'ICM-45686-P');
  assert.equal(firmwareImuModel(parseFirmwareReadout('IMU: LSM6DSV')), 'LSM6DSV');
  for (const imu of [undefined, '', 'None', 'none | I2C', 'Unknown', '--', 'N/A']) {
    assert.equal(firmwareImuModel({ imu }), undefined);
  }
});

test('USB sensor readout separates the model from the verified on/off state', () => {
  const raw = 'IMU: LSM6DSV\r\nMagnetometer: MMC5983MA (disabled)\r\nBattery: 91%';
  const info = parseFirmwareReadout(raw);
  assert.equal(info.imu, 'LSM6DSV');
  assert.equal(info.battery, '91%');
  assert.deepEqual(magnetometerInfo(info.magnetometer), {
    model: 'MMC5983MA', enabled: false, switchable: true,
  });
  assert.deepEqual(magnetometerInfo(' LIS3MDL (ENABLED) '), {
    model: 'LIS3MDL', enabled: true, switchable: true,
  });
  assert.equal(info.rawOutput, raw);
});

test('USB magnetometer controls require a model and an explicit state', () => {
  for (const value of [undefined, '', 'None (disabled)', 'Not searching (disabled)',
    'unavailable in this firmware', 'enabled', 'unknown (enabled)', 'MMC5983MA',
    'MMC5983MA (unknown)', 'MMC5983MA (enabled) cal']) {
    assert.ok(!magnetometerInfo(value)?.switchable, value);
  }
  assert.equal(magnetometerInfo('MMC5983MA').enabled, undefined);
  assert.equal(magnetometerInfo('Not searching (disabled)').enabled, false);
});

test('legacy console, absent and explicit bootloader values are distinct', () => {
  const old =
    'SlimeVR-Tracker-nRF-Receiver 0.6.9+0 (Commit abcdef1, Build 2026-11-01 01:00:00)\r\nRF Channel: 84 (default)';
  const info = parseFirmwareReadout(old);
  assert.equal(info.bootloader, undefined);
  assert.equal(info.commit, 'abcdef1');
  assert.equal(radioChannel(info), 84);
  for (const name of ['NRF5 Bootloader', 'None', 'UF2 Bootloader 0.0.0']) {
    assert.equal(
      parseFirmwareReadout(old + '\nBootloader: ' + name).bootloader,
      name
    );
  }
});
