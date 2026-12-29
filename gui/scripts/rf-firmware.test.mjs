import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFirmwareReadout,
  radioChannel,
  trackerCardProduct,
} from '../src/diagnostics/firmware-info.ts';

const name = 'SlimeVR-SuperMini-RF-Test 0.3.3+Sailwindy.Universal';
const info = [
  '> info',
  name + ' (Commit abc123456789, Build 2026-12-28 00:10:12 UTC)',
  'Board: SuperMini RF Universal',
  'SoC: nrf52840',
  'Target: supermini_rf/nrf52840',
  'Device address: 001122334455',
  'RF Channel: 40 (default)',
  'Uptime: 36:00:01.009',
  'RF Counters: invalid=0 rejected_ack=1 crc=2 overflow=3 fifo_full=4',
  'RF INFO protocol=1 device=1234567890abcdef channel=40 radio=on ack_rssi=1 strict_ack=1 selftest=1 result_query=1 state=idle init=ok detail=0',
].join('\r\n');

test('Universal readout uses the 48-bit hardware address independently of the USB serial', () => {
  const fields = parseFirmwareReadout(info);
  assert.equal(fields.firmware, name);
  assert.equal(fields.board, 'SuperMini RF Universal');
  assert.equal(fields.soc, 'nrf52840');
  assert.equal(fields.deviceAddress, '001122334455');
  assert.equal(fields.commit, 'abc123456789');
  assert.equal(fields.buildTime, '2026-12-28 00:10:12 UTC');
  assert.equal(fields.uptime, '36:00:01');
  assert.equal(radioChannel(fields), 40);
  assert.equal(fields.rfInit, 'ok');
  assert.equal(trackerCardProduct(fields).rfTest, true);
  assert.deepEqual(fields.rfCounters, {
    invalid: 0,
    rejectedAck: 1,
    crc: 2,
    overflow: 3,
    fifoFull: 4,
  });
});

test('radio disabled, unchecked and failed are distinct and corrupt counters stay hidden', () => {
  const failed = parseFirmwareReadout(
    info.replace('init=ok detail=0', 'init=failed detail=-5')
  );
  assert.equal(failed.rfInit, 'failed');
  assert.equal(failed.rfDetail, '-5');
  assert.equal(
    parseFirmwareReadout(info.replace('radio=on', 'radio=off')).rfInit,
    'off'
  );
  assert.equal(
    parseFirmwareReadout(info.replace('init=ok', 'init=unchecked')).rfInit,
    'unchecked'
  );
  assert.equal(
    parseFirmwareReadout(info.replace('crc=2', 'crc=-7')).rfCounters,
    undefined
  );
  assert.equal(
    parseFirmwareReadout(info.replace(name, 'SlimeVR-Tracker-nRF 1.2.3'))
      .rfInit,
    undefined
  );
});

test('0.3.2 can still report milliseconds and its channel through RF INFO', () => {
  const fields = parseFirmwareReadout(
    'SlimeVR-SuperMini-RF-Test 0.3.2+Sailwindy.Universal\nRF INFO protocol=1 channel=0 pps=100\n> uptime\nUptime: 61500 ms'
  );
  assert.equal(fields.uptime, '00:01:01');
  assert.equal(radioChannel(fields), 0);
  assert.equal(fields.rfInit, undefined);
  assert.equal(fields.rfCounters, undefined);
});
