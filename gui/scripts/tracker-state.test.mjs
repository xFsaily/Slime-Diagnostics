import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceFor, trackerState } from '../build/diagnostics/tracker-state.js';

// Deliberately different from SolarXR. This fixture does not assume a particular v22 schema.
const state = trackerState({
  hardwareId: (unit) => unit.address,
  sourceSerial: (unit) => unit.input,
  trackers: (unit) => unit.sensors,
  computed: (sensor) => sensor.virtual,
  online: (sensor) => sensor.alive,
  hasPose: (sensor) => sensor.orientation != null,
  primary: (sensor) => sensor.role === 'main',
});
const address = 'AABBCCDDEEFF';
const active = { alive: true, orientation: [1, 0, 0, 0], role: 'main' };

test('tracker association preserves wide host IDs and rejects reused IDs', () => {
  const source = { hardwareId: address, deviceId: 0xf1234567, hidTrackerId: 0x1234 };
  assert.equal(sourceFor(source.deviceId, address, [source]), source);
  assert.equal(sourceFor(0x67, address, [source]), undefined);
  assert.equal(sourceFor(source.deviceId, '112233445566', [source]), undefined);
});

test('independent tracker state selects a live physical sensor and matching receiver', () => {
  const cached = { ...active, alive: false };
  const usb = { input: 'USB', address, sensors: [cached, { ...active, virtual: true }] };
  const other = { input: 'RX-B', address, sensors: [{ ...active, role: 'aux' }] };
  const target = { input: 'rx-a', address, sensors: [{ ...active, role: 'aux' }, active] };
  const match = state.findTrackerReadout([usb, other, target], 'USB', address, 'RX-A');
  assert.equal(match.device, target);
  assert.equal(match.tracker, active);
  assert.equal(match.hasPose, true);
  assert.equal(state.findTrackerReadout([usb], 'USB').online, false);
});

test('wireless pairing counts exclude USB, stale sensors and other receivers', () => {
  const devices = [
    { input: 'USB', address, sensors: [active] },
    { input: 'RX-A', address, sensors: [{ ...active, alive: false }] },
    { input: 'RX-B', address, sensors: [active] },
  ];
  const wireless = state.findWirelessTrackers(devices, new Set(['RX-A', 'RX-B']));
  assert.equal(state.receiverPairings([address], 'RX-A', wireless).onlineCount, 0);
  assert.equal(state.receiverPairings([address, address], 'RX-B', wireless).onlineCount, 1);
  assert.equal(state.receiverPairings([address], 'USB', wireless).onlineCount, 0);
});
