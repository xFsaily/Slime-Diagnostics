// Run after DiagnosticLogSmoke.java in the same temporary directory.
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { createDebugLog } from '../dev/test-debug-log.ts';

const metrics = process.argv.slice(2);
const archive = await createDebugLog('test-logs', 'preview').archive();
const files = unzipSync(archive.bytes);
const summary = JSON.parse(strFromU8(files['summary.json']));
assert.equal(summary.format, 4);
assert.equal(summary.samples, 2);
assert.equal(summary.skipped, 0);
const timeline = strFromU8(files['timeline.jsonl']).trim().split('\n').map(JSON.parse);
for (const event of ['server.started', 'serial.sent', 'rf.test_requested', 'rf.test_finished', 'server.stopped']) {
  assert.ok(timeline.some((entry) => entry.event === event), event);
}
const radio = strFromU8(files['rf-tests/run-1.jsonl']).trim().split('\n').map(JSON.parse);
assert.deepEqual(radio.map((row) => row.event), ['test_requested', 'test_finished']);
const csv = strFromU8(files['trackers.csv']);
const [header, all, sparse] = csv.trimEnd().split('\n').map((line) => line.split(','));
assert.deepEqual(header, ['time', 'profile', 'hardwareId', 'status', ...metrics]);
assert.deepEqual(JSON.parse(strFromU8(files['schema.json'])).files['trackers.csv'].columns, header);
assert.equal(all[3], 'OK');
assert.equal(sparse[3], 'BUSY');
assert.deepEqual(all.slice(4), metrics.map((key, i) => key === 'calibrated' ? 'false' : String(i + 1)));
const values = new Map([['windows_hit', '255'], ['windows_missed', '0'], ['neighbor_error_deg', '-4.5']]);
assert.deepEqual(sparse.slice(4), metrics.map((key) => values.get(key) ?? ''));
const index = strFromU8(files['tracker-devices.jsonl']);
const profile = JSON.parse(index);
assert.equal(profile.sensor, 3);
assert.ok(profile.hardwareId && profile.serial);
assert.equal(all[2], profile.hardwareId);
assert.equal(sparse[1], String(profile.profile));
for (const bytes of Object.values(files)) {
  assert.doesNotMatch(strFromU8(bytes), /010203040506|1234567890ABCDEF|private_argument/i);
}
console.log('OK  JVM to diagnostics ZIP, ' + metrics.length + ' columns, sparse values and device aliases');
