// node --test gui/scripts/test-debug-log.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { unzipSync, strFromU8 } from 'fflate';
import { createDebugLog } from '../dev/test-debug-log.ts';
import { saveDeepArchive } from '../dev/deep-archive.mjs';

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'slime-diagnostics-'));
  const rf = join(root, 'rf-tests');
  const debug = join(root, 'test-debug');
  await mkdir(rf);
  await mkdir(debug);
  return { root, rf, debug, log: createDebugLog(root, 'preview') };
}
function unpack(bytes) {
  const archive = unzipSync(bytes);
  return Object.fromEntries(
    Object.entries(archive).map(([key, value]) => [key, strFromU8(value)])
  );
}
const jsonl = (rows) => rows.map((row) => JSON.stringify(row) + '\n').join('');

test('sparse rows preserve zero, false and high bits, legacy rows and corrupt masks stay independent', async () => {
  const { log, debug } = await setup();
  const t = Date.now() - 10000;
  const suffix = '2026-12-15_1797206400123_712.jsonl';
  const mask = (
    2 ** 9 +
    2 ** 31 +
    2 ** 32 +
    2 ** 33 +
    2 ** 34 +
    2 ** 35
  ).toString(36);
  const valid = [t, 1, 'OK', mask, false, 3300, 250, 0, -12.3, 2.4];
  await writeFile(
    join(debug, 'tracker-devices-' + suffix),
    jsonl([{ profile: 1, hardwareId: '1234567890AA' }])
  );
  await writeFile(
    join(debug, 'trackers-' + suffix),
    jsonl([
      valid,
      [t, 1, 'OK', 220, -43, 220, 0, 0, 85, 3.96, 27.5],
      [t, 1, 'OK', (2 ** 40).toString(36), 5],
      [t, 1, 'OK', '1!', 5],
      [t, 1, 'OK', '1', null],
      [t, 1, 'OK', '1', '=1+1'],
      valid.slice(0, -1),
      [...valid, 1],
      [t + 1000, 1, 'BUSY', (2 ** 35).toString(36), 0],
    ])
  );
  const archive = await log.archive();
  assert.match(archive.name, /^Slime-Diagnostics-\d.*\.zip$/);
  const files = unpack(archive.bytes);
  assert.match(files['README.md'], /^# Slime Diagnostics /);
  const summary = JSON.parse(files['summary.json']);
  assert.equal(summary.format, 4);
  assert.equal(summary.skipped, 6);
  assert.equal(summary.samples, 3);
  const [header, first, legacy, last] = files['trackers.csv']
    .trimEnd()
    .split('\n')
    .map((line) => line.split(','));
  const dictionary = JSON.parse(files['schema.json']);
  assert.equal(dictionary.archive, 'diagnostics');
  assert.equal(dictionary.format, summary.format);
  assert.deepEqual(dictionary.files['trackers.csv'].columns, header);
  assert.deepEqual(Object.keys(dictionary.tables.sample.fields), header);
  assert.equal(dictionary.tables.sample.fields.rssi_dbm.unit, 'dBm');
  assert.equal(dictionary.tables.sample.fields.calibrated.type, 'boolean');
  assert.equal(dictionary.tables.sample.fields.windows_missed.type, 'integer');
  for (const key of header) {
    assert.ok(dictionary.tables.sample.fields[key].description);
    assert.ok(files['README.md'].includes('`' + key + '`'));
  }
  for (const key of Object.keys(summary))
    assert.ok(dictionary.tables.summary.fields[key], key);
  assert.deepEqual(dictionary.joins, [
    ['trackers.csv.profile', 'tracker-devices.jsonl.profile'],
  ]);
  assert.deepEqual(header.slice(36, 40), [
    'windows_hit',
    'windows_missed',
    'yaw_correction_deg',
    'filter_delta_deg',
  ]);
  assert.equal(first[header.indexOf('calibrated')], 'false');
  assert.equal(first[header.indexOf('tps')], '');
  assert.deepEqual(first.slice(35, 40), ['3300', '250', '0', '-12.3', '2.4']);
  assert.equal(legacy[header.indexOf('tps')], '220');
  assert.ok(legacy.slice(36).every((v) => v === ''));
  assert.deepEqual(last.slice(36, 40), ['', '', '', '0']);
  assert.ok(last.slice(40).every((v) => v === ''));
});

test('alignment metrics, profile settings and button codes export without raw captures', async () => {
  const { log, debug } = await setup();
  const suffix = '2026-12-15_1797206400123_957.jsonl';
  const profile = {
    profile: 1,
    hardwareId: '1234567890AA',
    filter_mode: 'PREDICTION',
    filter_amount: 0.2,
    drift_requested: true,
    drift_active: false,
    drift_max_resets: 6,
    mount_fix_z_deg: 3,
    stay_enabled: true,
  };
  await writeFile(join(debug, 'tracker-devices-' + suffix), jsonl([profile]));
  await writeFile(
    join(debug, 'trackers-' + suffix),
    jsonl([[Date.now(), 1, 'OK', (15 * 2 ** 36).toString(36), 0, 0, 0.1, 2.3]])
  );
  await log.record({
    event: 'tracker.button',
    action: 'double',
    button_code: 2,
  });
  const folder = join(debug, 'deep-debug');
  await mkdir(folder);
  const path = join(folder, 'deep-123.jsonl.gz');
  await writeFile(path, 'PRIVATE');
  const files = unpack((await log.archive()).bytes);
  assert.ok(!JSON.stringify(files).includes('PRIVATE'));
  assert.deepEqual(
    files['trackers.csv'].trim().split('\n')[1].split(',').slice(-4),
    ['0', '0', '0.1', '2.3']
  );
  const device = JSON.parse(files['tracker-devices.jsonl']);
  assert.deepEqual(device, { ...profile, hardwareId: 'device-1' });
  assert.equal(JSON.parse(files['timeline.jsonl']).button_code, 2);
  await log.trackerLogStorage('clear');
  assert.equal(await readFile(path, 'utf8'), 'PRIVATE');
  assert.equal((await log.deepCapture('status')).running, false);
  await assert.rejects(log.deepCapture('start'));
  await assert.rejects(log.deepCapture('delete'));
});
const serial = '12345678ABCDEF01';

test('desktop saves the deep ZIP exclusively and rolls back an interrupted export', async () => {
  const { root, debug } = await setup();
  const log = createDebugLog(root, 'desktop');
  const folder = join(debug, 'deep-debug');
  await mkdir(folder);
  const file = 'deep-' + Date.now() + '-' + randomUUID() + '.jsonl.gz';
  const bytes = gzipSync('fixture');
  await writeFile(join(folder, file), bytes);
  const destination = await log.withDeepArchive(
    async (name, _count, stream) => {
      const output = join(root, name);
      await saveDeepArchive(output, stream);
      return output;
    }
  );
  async function* interrupted() {
    yield Buffer.from('partial');
    throw new Error('interrupted');
  }
  await assert.rejects(saveDeepArchive(destination, interrupted()), {
    code: 'EEXIST',
  });
  assert.ok(bytes.equals(unzipSync(await readFile(destination))[file]));
  const partial = join(root, 'partial.zip');
  await assert.rejects(saveDeepArchive(partial, interrupted()), /interrupted/);
  await assert.rejects(readFile(partial), { code: 'ENOENT' });
  await log.deepStorage('clear');
  assert.ok(bytes.equals(unzipSync(await readFile(destination))[file]));
});

test('deep storage includes live bytes but exports and clears only stopped recordings', async () => {
  const { debug, log } = await setup();
  assert.equal((await log.deepStorage('usage')).bytes, 0);
  await assert.rejects(log.deepStorage('../clear'));
  const folder = join(debug, 'deep-debug');
  await mkdir(folder);
  const state = join(debug, 'deep-state.json');
  const now = Date.now();
  const file = (time) => 'deep-' + time + '-' + randomUUID() + '.jsonl.gz';
  const a = file(now - 5000),
    b = file(now - 3000),
    live = file(now - 1000);
  const first = gzipSync(randomBytes(620000)),
    second = gzipSync('PRIVATE');
  const status = {
    instance: randomUUID(),
    running: true,
    time: now - 100,
    file: live,
  };
  await writeFile(state, JSON.stringify(status));
  await writeFile(join(folder, a), first);
  await writeFile(join(folder, b), second);
  await writeFile(join(folder, live), 'live');
  await writeFile(join(folder, 'other.jsonl.gz'), 'unrelated');
  await mkdir(join(folder, file(now - 2000)));
  const daily = join(debug, 'tracker-devices-2026-12-15.jsonl');
  await writeFile(daily, 'daily');
  assert.deepEqual(await log.deepStorage('usage'), {
    bytes: first.length + second.length + 4,
    files: 3,
    ready: 2,
    removedBytes: 0,
    partial: false,
  });
  const exported = await log.withDeepArchive(async (name, count, stream) => {
    assert.match(name, /^Slime-Diagnostics-Deep-.*\.zip$/);
    assert.equal(count, 2);
    await assert.rejects(log.deepStorage('clear'));
    await assert.rejects(log.withDeepArchive(async () => {}));
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return unzipSync(Buffer.concat(chunks));
  });
  assert.deepEqual(
    Object.keys(exported).sort(),
    [a, b, 'README.md', 'schema.json'].sort()
  );
  const deep = JSON.parse(strFromU8(exported['schema.json']));
  assert.equal(deep.archive, 'deep');
  assert.equal(deep.time.ticks_per_second, 1000000);
  assert.deepEqual(deep.files['deep-*.jsonl.gz'].records.hid.has, [
    'us',
    'hid',
  ]);
  assert.deepEqual(deep.frame_types.pose_mag.values, [
    'qw',
    'qx',
    'qy',
    'qz',
    'mx',
    'my',
    'mz',
  ]);
  assert.equal(deep.frame_types.pose_accel.values.length, 7);
  assert.equal(deep.frame_types.pose_udp.values.length, 4);
  assert.equal(deep.frame_types.accel_udp.values.length, 3);
  assert.equal(deep.frame_types.mag_udp.values.length, 3);
  assert.equal(deep.tables.footer.fields.dropped.type, 'integer');
  const guide = strFromU8(exported['README.md']);
  assert.match(guide, /Base64/);
  assert.match(guide, /dropped/);
  for (const key of ['README.md', 'schema.json']) {
    const text = strFromU8(exported[key]);
    assert.ok(!text.includes(live) && !text.includes(folder));
    assert.doesNotMatch(text, /PRIVATE|trackers\.csv/);
  }
  assert.ok(first.equals(exported[a]) && second.equals(exported[b]));
  assert.deepEqual(await log.deepStorage('clear'), {
    files: 1,
    ready: 0,
    bytes: 4,
    removedBytes: first.length + second.length,
    partial: false,
  });
  await assert.rejects(log.withDeepArchive(async () => {}));
  assert.equal(await readFile(join(folder, live), 'utf8'), 'live');
  assert.equal(
    await readFile(join(folder, 'other.jsonl.gz'), 'utf8'),
    'unrelated'
  );
  assert.equal(await readFile(daily, 'utf8'), 'daily');
  await writeFile(state, JSON.stringify({ ...status, running: false }));
  assert.equal((await log.deepCapture('status')).path, join(folder, live));
  assert.equal((await log.deepStorage('clear')).removedBytes, 4);
  assert.equal((await log.deepCapture('status')).path, folder);
});

test('deep cleanup protects an unpublished start, stale recording and unknown state', async () => {
  const { debug, log } = await setup();
  const folder = join(debug, 'deep-debug');
  await mkdir(folder);
  const now = Date.now() - 20000;
  const name = 'deep-' + now + '-' + randomUUID() + '.jsonl.gz';
  const path = join(folder, name);
  const state = join(debug, 'deep-state.json');
  await writeFile(path, 'capturing');
  const status = { instance: randomUUID(), time: now - 500, running: false };
  await writeFile(state, JSON.stringify(status));
  assert.equal((await log.deepStorage('clear')).ready, 0);
  await writeFile(
    state,
    JSON.stringify({ ...status, time: now + 1, running: true, file: name })
  );
  assert.equal((await log.deepStorage('clear')).ready, 0);
  await writeFile(
    state,
    JSON.stringify({ ...status, time: now + 1, running: true, file: 'bad' })
  );
  await assert.rejects(log.deepStorage('clear'));
  await assert.rejects(log.withDeepArchive(async () => {}));
  assert.equal(await readFile(path, 'utf8'), 'capturing');
  await writeFile(state, JSON.stringify({ ...status, time: now + 100 }));
  await assert.rejects(
    log.withDeepArchive(async (_name, _count, stream) => {
      for await (const chunk of stream)
        if (chunk.length) throw new Error('cancel');
    }),
    /cancel/
  );
  assert.equal((await log.deepStorage('clear')).files, 0);
});

test('daily monitoring defaults to on, survives restart and stays independent of retention and cleanup', async () => {
  const { root, debug, log } = await setup();
  assert.equal(await log.trackerMonitoring(), true);
  await log.trackerRetention(30);
  assert.equal(await log.trackerMonitoring(false), false);
  await log.trackerLogStorage('clear');
  const restarted = createDebugLog(root, 'preview');
  assert.equal(await restarted.trackerMonitoring(), false);
  assert.equal(await restarted.trackerRetention(), 30);
  await assert.rejects(restarted.trackerMonitoring('false'));
  assert.equal(await restarted.trackerMonitoring(true), true);
  assert.equal(
    (await readFile(join(debug, 'tracker-monitor-enabled.txt'), 'utf8')).trim(),
    'true'
  );
});

test('size and clear target the same tracker samples and profiles without touching other logs', async () => {
  const { root, debug, rf, log } = await setup();
  const suffix = '2026-12-15_1797206400123_1234.jsonl';
  const samples = [
    'trackers-' + suffix,
    'tracker-devices-' + suffix,
    'trackers-2026-12-08.jsonl',
    'tracker-devices-2026-12-10_1797206400123_88.jsonl',
  ];
  const keep = [
    'server-2026-12-15.jsonl',
    'app-2026-12-15.jsonl',
    'trackers-2026-02-30.jsonl',
    'tracker-devices-2026-12-15.jsonl',
    'trackers-2026-12-15.jsonl.bak',
    'tracking.zip',
  ];
  const archive = join(debug, 'archive');
  await mkdir(archive);
  await mkdir(join(debug, 'trackers-2026-12-03.jsonl'));
  await writeFile(join(archive, samples[0]), 'archive');
  await writeFile(
    join(rf, 'rf-test-2026-12-15_01-01-01.000Z-123-42.jsonl'),
    'wireless'
  );
  await log.trackerRetention(30);
  for (const name of keep) await writeFile(join(debug, name), 'kept');
  for (let i = 0; i < samples.length; i++)
    await writeFile(join(debug, samples[i]), Buffer.alloc(100 + i));
  const before = await log.trackerLogStorage('usage');
  assert.deepEqual(before, {
    bytes: 406,
    files: 4,
    removedBytes: 0,
    partial: false,
  });
  await assert.rejects(log.trackerLogStorage('../clear'));
  const report = await log.trackerLogStorage('clear');
  assert.deepEqual(report, {
    bytes: 0,
    files: 0,
    removedBytes: 406,
    partial: false,
  });
  assert.equal(await log.trackerRetention(), 30);
  for (const name of keep)
    assert.equal(await readFile(join(debug, name), 'utf8'), 'kept');
  assert.equal(await readFile(join(archive, samples[0]), 'utf8'), 'archive');
  assert.equal(
    await readFile(
      join(rf, 'rf-test-2026-12-15_01-01-01.000Z-123-42.jsonl'),
      'utf8'
    ),
    'wireless'
  );
  assert.equal((await log.trackerLogStorage('clear')).removedBytes, 0);
  await writeFile(join(debug, samples[0]), 'new data');
  assert.equal(
    (await createDebugLog(root, 'desktop').trackerLogStorage('usage')).bytes,
    8
  );
});

test('a clear cannot run while exporting, nor remove an index when the sample path is blocked', async () => {
  const { log, debug } = await setup();
  const suffix = '2026-12-15_1797206400123_356.jsonl';
  const index = join(debug, 'tracker-devices-' + suffix);
  await writeFile(index, 'keep');
  await mkdir(join(debug, 'trackers-' + suffix));
  const exporting = log.archive();
  await assert.rejects(log.trackerLogStorage('clear'));
  await exporting;
  const clearing = log.trackerLogStorage('clear');
  await assert.rejects(log.trackerLogStorage('clear'));
  await assert.rejects(log.archive());
  assert.deepEqual(await clearing, {
    bytes: 4,
    files: 1,
    removedBytes: 0,
    partial: true,
  });
  assert.equal(await readFile(index, 'utf8'), 'keep');
});

test('retention survives restart and changes only the tracker export window', async () => {
  const { root, debug, log } = await setup();
  const day = 86400000;
  const today = Math.floor(Date.now() / day) * day;
  const date = (age) => new Date(today - age * day).toISOString();
  assert.equal(await log.trackerRetention(), 7);
  const path = join(debug, 'trackers-2026-12-15.jsonl');
  const original = jsonl(
    [0, 1, 6, 7, 29, 30].map((age) => ({
      event: 'tracker.sample',
      time: date(age),
      tps: 220,
    }))
  );
  await writeFile(path, original);
  await writeFile(
    join(debug, 'server-2026-12-15.jsonl'),
    jsonl([
      { time: date(2), event: 'pair.start' },
      { time: date(9), event: 'pair.start' },
    ])
  );
  async function check(days, expected) {
    const reopened = createDebugLog(root, 'desktop');
    assert.equal(await reopened.trackerRetention(), days);
    const summary = JSON.parse(
      unpack((await reopened.archive()).bytes)['summary.json']
    );
    assert.equal(summary.tracker_retention_days, days);
    assert.equal(summary.tracker_since, date(days - 1));
    assert.equal(summary.samples, expected);
    assert.equal(summary.events, 1);
  }
  await check(7, 3);
  await log.trackerRetention(30);
  await check(30, 5);
  for (const bad of [0, -1, null, '7', 1.2, 2147483648, NaN]) {
    await assert.rejects(log.trackerRetention(bad));
  }
  await check(30, 5);
  await log.trackerRetention(1);
  await check(1, 1);
  await log.trackerRetention(7);
  await check(7, 3);
  assert.equal(await readFile(path, 'utf8'), original);
});

test('one-second CSV joins the matching device after a change, restart or format upgrade', async () => {
  const { log, debug } = await setup();
  const t = Date.now() - 10000;
  const hardwareId = '112233445566';
  const d = {
    profile: 1,
    hardwareId,
    serial,
    sensor: 0,
    mode: 'wireless',
    board: 'GENERIC_NRF',
    mcu: 'NRF52',
    mag: 'ENABLED',
    imu: 'LSM6DSV',
    version: '0.3.0',
    firmware_date: '2026-12-01',
    name: 'private',
    details: 'secret',
  };
  const a = '2026-12-15_1797206400123_42.jsonl';
  const b = '2026-12-15_1797206402123_99.jsonl';
  const row = [t, 1, 'OK', 220, -43, 220, 0, 0, 85, 3.96, 27.5];
  await writeFile(
    join(debug, 'tracker-devices-' + a),
    jsonl([d, { ...d, profile: 2, version: '0.3.1' }])
  );
  await writeFile(
    join(debug, 'trackers-' + a),
    jsonl([
      [t - 8 * 86400000, ...row.slice(1)],
      row,
      [t + 1000, 2, 'BUSY', 0, null, 219, 1, 0.45, 0, null, -26, null, false],
    ])
  );
  await writeFile(
    join(debug, 'tracker-devices-' + b),
    jsonl([{ ...d, hardwareId: '1234567890AA' }])
  );
  await writeFile(
    join(debug, 'trackers-' + b),
    jsonl([[t + 2000, ...row.slice(1)]])
  );
  await writeFile(
    join(debug, 'trackers-2026-12-14.jsonl'),
    jsonl([
      {
        event: 'tracker.sample',
        time: new Date(t - 5000).toISOString(),
        hardwareId,
        tps: 205,
      },
    ])
  );
  await log.record({
    event: 'tracker.status',
    status: 'OK',
    hardwareId,
    serial,
  });
  const result = await log.archive();
  assert.equal(result.partial, false);
  const files = unpack(result.bytes);
  assert.doesNotMatch(
    Object.values(files).join(' '),
    /112233445566|1234567890AA|12345678ABCDEF01|secret|private/
  );
  const summary = JSON.parse(files['summary.json']);
  assert.equal(summary.samples, 4);
  assert.equal(summary.legacy_samples, 1);
  assert.equal(summary.tracker_interval_seconds, 1);
  assert.equal(summary.tracker_profiles, 3);
  const event = JSON.parse(files['timeline.jsonl']);
  assert.equal(
    JSON.parse(files['trackers.jsonl']).hardwareId,
    event.hardwareId
  );
  const index = files['tracker-devices.jsonl']
    .trim()
    .split('\n')
    .map(JSON.parse);
  const [header, first, second, third] = files['trackers.csv']
    .trimEnd()
    .split('\n')
    .map((line) => line.split(','));
  assert.equal(header.length, 44);
  assert.ok(first.slice(14).every((value) => value === ''));
  assert.equal(first[2], event.hardwareId);
  assert.equal(first[0], new Date(t).toISOString());
  assert.deepEqual(first.slice(3, 14), [
    'OK',
    '220',
    '-43',
    '220',
    '0',
    '0',
    '85',
    '3.96',
    '27.5',
    '',
    '',
  ]);
  assert.deepEqual(second.slice(3, 14), [
    'BUSY',
    '0',
    '',
    '219',
    '1',
    '0.45',
    '0',
    '',
    '-26',
    '',
    'false',
  ]);
  assert.equal(second[2], first[2]);
  assert.notEqual(third[2], first[2]);
  assert.notEqual(first[1], third[1]);
  assert.equal(
    index.find((d) => d.profile === Number(second[1])).version,
    '0.3.1'
  );
  for (const ref of index) {
    assert.equal(ref.serial, event.serial);
    assert.equal(ref.mag, 'ENABLED');
    assert.equal(ref.firmware_date, '2026-12-01');
  }
});

test('truncated one-second data keeps its index and skips missing or unsafe rows', async () => {
  const { log, debug } = await setup();
  const suffix = '2026-12-15_1797206400123_1234.jsonl';
  const valid = [Date.now(), 1, 'OK', 224, -62, 218, 0, 0, 72, 3.84, 30.5];
  // Legacy and compact files have independent budgets.
  await writeFile(
    join(debug, 'trackers-2026-12-15.jsonl'),
    jsonl([{ time: new Date().toISOString(), event: 'tracker.sample' }])
  );
  await writeFile(
    join(debug, 'tracker-devices-' + suffix),
    jsonl([{ profile: 1, hardwareId: 'AABBCCDDEEFF' }])
  );
  await writeFile(
    join(debug, 'trackers-' + suffix),
    ' '.repeat(16 * 1024 * 1024) +
      '\n' +
      jsonl([
        [valid[0], 1, '=secret', ...valid.slice(3)],
        [...valid.slice(0, 3), '=secret', ...valid.slice(4)],
        [valid[0], 2, ...valid.slice(2)],
        valid,
      ]) +
      '['
  );
  const result = await log.archive();
  assert.equal(result.partial, true);
  const files = unpack(result.bytes);
  assert.doesNotMatch(Object.values(files).join(' '), /secret|AABBCCDDEEFF/);
  const summary = JSON.parse(files['summary.json']);
  assert.equal(summary.skipped, 5);
  assert.equal(summary.samples, 2);
  assert.equal(summary.legacy_samples, 1);
  assert.equal(summary.truncated, 0);
  assert.match(files['trackers.csv'], /224,-62,218,0/);
});

test('health CSV streams across chunks, keeps both ends, removes private data and handles stalled motion', async () => {
  const { log, debug } = await setup();
  const suffix = '2026-12-15_1797206400123_1234.jsonl';
  const t = Date.now() - 200000;
  await writeFile(
    join(debug, 'tracker-devices-' + suffix),
    jsonl([
      {
        profile: 1,
        serial,
        hardwareId: 'AABBCCDDEEFF',
        position: 'CHEST',
        mount_x_deg: 45,
        customName: 'HIDDEN',
      },
    ])
  );
  const sample = [
    t,
    1,
    'OK',
    219,
    -44,
    219,
    0,
    0,
    82,
    3.9,
    31.5,
    null,
    null,
    218,
    3,
    9.2,
    -76,
    -40,
    18.2,
    3.16,
    225,
    7,
    1500,
    1450,
    30.2,
    33.4,
    -33.1,
    1.02,
    1.33,
    -0.2,
    121,
    203,
    -450,
    508,
    6400,
  ];
  const middle = [t + 1, ...sample.slice(1)];
  const tail = [t + 2000, ...sample.slice(1, 13), 0, 2003];
  await writeFile(
    join(debug, 'trackers-' + suffix),
    jsonl([sample]) + jsonl([middle]).repeat(120000) + jsonl([tail])
  );
  await log.record({ event: 'firmware.result', serial, uptimeSeconds: 300 });
  await log.record({ event: 'firmware.result', serial, uptimeSeconds: 600 });
  await log.record({ event: 'firmware.result', serial, uptimeSeconds: 4 });
  await log.record({ event: 'tracker.pose_stalled', serial, elapsed_ms: 2003 });
  let location;
  await log.withArchive(async (path, name, partial) => {
    location = path;
    assert.equal(partial, false);
    const files = unpack(await readFile(path));
    const summary = JSON.parse(files['summary.json']);
    assert.equal(summary.samples, 120002);
    assert.equal(summary.compact_first, new Date(t).toISOString());
    assert.equal(summary.compact_last, new Date(t + 2000).toISOString());
    const [header, first, ...rest] = files['trackers.csv'].trim().split('\n');
    const names = header.split(',');
    const values = first.split(',');
    assert.equal(values[names.indexOf('rx_reports')], '1500');
    assert.equal(values[names.indexOf('mag_mg')], '508');
    assert.equal(values[names.indexOf('battery_remaining_s')], '6400');
    assert.equal(rest.at(-1).split(',')[names.indexOf('pose_count')], '0');
    const profile = JSON.parse(files['tracker-devices.jsonl']);
    assert.equal(profile.position, 'CHEST');
    assert.equal(profile.mount_x_deg, 45);
    assert.doesNotMatch(files['tracker-devices.jsonl'], /HIDDEN|AABBCCDDEEFF/);
    const timeline = files['timeline.jsonl'].trim().split('\n').map(JSON.parse);
    const restarts = timeline.filter(
      (x) => x.event === 'tracker.restart_suspected'
    );
    assert.equal(restarts.length, 1);
    assert.equal(restarts[0].previous_uptime_s, 600);
    assert.equal(restarts[0].uptime_s, 4);
  });
  await assert.rejects(readFile(location), { code: 'ENOENT' });
});

test('tracker samples retain telemetry and join the status timeline by anonymous IDs', async () => {
  const { log, debug } = await setup();
  const hardwareId = 'AABBCCDDEEFF';
  const t = Date.now();
  const sample = {
    event: 'tracker.sample',
    time: new Date(t - 5000).toISOString(),
    hardwareId,
    serial,
    mode: 'wireless',
    sensor: 0,
    status: 'OK',
    imu: 'LSM6DSV',
    tps: 221,
    rssi_dbm: -53,
    lost: 0,
    received: 217,
    loss_pct: 0,
    battery_pct: 70,
    voltage_v: 3.87,
    temperature_c: 29.5,
    calibrated: false,
    name: 'secret',
  };
  await writeFile(
    join(debug, 'trackers-2026-12-15.jsonl'),
    jsonl([{ ...sample, time: new Date(t).toISOString(), rssi_dbm: -62 }])
  );
  await writeFile(
    join(debug, 'trackers-2026-12-14.jsonl'),
    jsonl([
      { ...sample, time: new Date(t - 8 * 86400000).toISOString() },
      sample,
    ])
  );
  await log.record({
    event: 'tracker.status',
    previous: 'OK',
    status: 'TIMED_OUT',
    serial,
    hardwareId,
  });
  const result = await log.archive();
  assert.equal(result.partial, false);
  const archive = unpack(result.bytes);
  const samples = archive['trackers.jsonl'].trim().split('\n').map(JSON.parse);
  const status = JSON.parse(archive['timeline.jsonl']);
  assert.equal(status.previous, 'OK');
  assert.equal(status.status, 'TIMED_OUT');
  assert.notEqual(status.serial, status.hardwareId);
  assert.deepEqual(samples[0], {
    ...Object.fromEntries(Object.entries(sample).filter(([k]) => k !== 'name')),
    hardwareId: status.hardwareId,
    serial: status.serial,
  });
  assert.equal(samples[1].rssi_dbm, -62);
  assert.equal(JSON.parse(archive['summary.json']).samples, 2);
  assert.doesNotMatch(
    Object.values(archive).join(' '),
    /secret|AABBCCDDEEFF|12345678ABCDEF01/
  );
});

test('large tracker logs keep the newest samples without crowding out other diagnostics', async () => {
  const { debug, log } = await setup();
  const time = new Date().toISOString();
  const sample = { event: 'tracker.sample', time, tps: 201 };
  await writeFile(
    join(debug, 'trackers-2026-12-15.jsonl'),
    jsonl([{ ...sample, tps: 42 }]) +
      ' '.repeat(16 * 1024 * 1024) +
      '\n' +
      jsonl([sample]).repeat(3000)
  );
  await log.record({ event: 'pair.progress', status: 'OK' });
  const result = await log.archive();
  const archive = unpack(result.bytes);
  assert.equal(result.partial, true);
  const samples = archive['trackers.jsonl'].trim().split('\n').map(JSON.parse);
  assert.equal(samples.length, 3000);
  assert.equal(samples.at(-1).tps, 201);
  assert.equal(JSON.parse(archive['timeline.jsonl']).event, 'pair.progress');
  assert.equal(JSON.parse(archive['summary.json']).truncated, 1);
});

test('exports one ordered timeline with consistent device aliases, excluding private fields and old records', async () => {
  const { root, rf, debug, log } = await setup();
  const time = new Date(Date.now() - 10000).toISOString();
  const old = new Date(Date.now() - 8 * 86400000).toISOString();
  const data = jsonl([
    { time, event: 'usb.detected', serial, port: 'COM20' },
    { time: old, event: 'usb.removed', serial },
    {
      time,
      event: 'pair.progress',
      request_id: 4,
      stage: 'WAITING_FOR_POSE',
      status: 'NO_WIRELESS_DATA',
      reports: 0,
      receiverSeen: true,
    },
  ]);
  await writeFile(join(debug, 'server-2026-12-15.jsonl'), data);
  await writeFile(join(root, 'slimevr-server.log'), 'secret');
  await writeFile(join(debug, 'vrconfig.yml'), 'secret');
  await writeFile(
    join(rf, 'rf-test-2026-12-15_01-01-01.000Z-123-42.jsonl'),
    jsonl([
      {
        time,
        event: 'test_requested',
        board_a: { serial, port: 'COM20', password: 'secret' },
      },
      { time, event: 'serial_rx', text: 'secret' },
      {
        time,
        event: 'radio_info',
        fields: {
          device: serial.toLowerCase(),
          channel: '40',
          extra: 'secret',
        },
      },
      {
        time,
        event: 'rf_round',
        forward: { sent: 25, received: 24, rssi_dbm: -34 },
        return: { received: 22 },
      },
      {
        time,
        event: 'rf_selftest',
        fields: {
          chip: 'ok',
          usb: 'ok',
          radio: 'failed',
          detail: '-5',
          device: serial,
          extra: 'secret',
        },
      },
      {
        time,
        event: 'rf_diagnostics',
        fields: {
          run: '2147483647',
          role: 'ping',
          invalid: '0',
          overflow: '1',
          rejected_ack: '2',
          crc: '3',
          fifo_full: '4',
          status: 'secret',
          detail: serial,
        },
      },
    ])
  );
  await Promise.all([
    log.record({
      event: 'flash.failed',
      port: 'COM20',
      serial,
      requestId: 4,
      error: 'layout',
      file: 'secret.uf2',
      stack: 'secret',
    }),
    log.record({
      event: 'device.rename',
      hardwareId: 'ABCDABCDABCD',
      name: 'secret',
    }),
  ]);
  const result = await log.archive();
  assert.equal(result.partial, false);
  const files = unpack(result.bytes);
  const text = Object.values(files).join(' ');
  assert.doesNotMatch(
    text,
    /secret|ABCDABCDABCD|12345678abcdef01|serial_rx|usb.removed/i
  );
  const timeline = files['timeline.jsonl'].trim().split('\n').map(JSON.parse);
  assert.equal(timeline.length, 4);
  assert.equal(timeline[0].serial, timeline[2].serial);
  assert.equal(timeline[2].request_id, 4);
  assert.equal(timeline[1].reports, 0);
  const run = files['rf-tests/run-1.jsonl'].trim().split('\n').map(JSON.parse);
  assert.equal(run[0].board_a.serial, timeline[0].serial);
  assert.equal(run[1].fields.device, timeline[0].serial);
  assert.equal(run[2].forward.rssi_dbm, -34);
  assert.deepEqual(run[3].fields, {
    chip: 'ok',
    usb: 'ok',
    radio: 'failed',
    detail: -5,
  });
  assert.deepEqual(run[4].fields, {
    run: 2147483647,
    role: 'ping',
    invalid: 0,
    overflow: 1,
    rejected_ack: 2,
    crc: 3,
    fifo_full: 4,
  });
  const schema = JSON.parse(files['schema.json']);
  assert.equal(schema.tables.direction.fields.loss_pct.unit, '%');
  assert.equal(schema.placements[6], '7 cm 垂直交叉');
  assert.match(files['README.md'], /GUIDE_STEP_COMPLETE/);
  assert.equal(JSON.parse(files['summary.json']).tests, 1);
  assert.equal(
    await readFile(join(debug, 'server-2026-12-15.jsonl'), 'utf8'),
    data
  );
  const local = await readFile(
    join(
      debug,
      (await readdir(debug)).find((f) => f.startsWith('app-'))
    ),
    'utf8'
  );
  assert.ok(local.includes(serial));
  assert.ok(!local.includes('secret'));
});

test('handles empty history, malformed final lines and valid data after a failed event', async () => {
  const { log, debug } = await setup();
  const empty = unpack((await log.archive()).bytes);
  assert.equal(empty['timeline.jsonl'], '');
  assert.equal(JSON.parse(empty['schema.json']).format, 1);
  assert.ok(empty['README.md'].includes('summary.json'));
  await assert.rejects(log.record({ event: '../../bad' }));
  await writeFile(join(debug, 'server-2026-12-15.jsonl'), '{"time":"');
  await log.record({ event: 'firmware.result', status: 'busy', port: 'COM30' });
  const result = await log.archive();
  assert.equal(result.partial, true);
  assert.match(unpack(result.bytes)['timeline.jsonl'], /COM30/);
});

test('oversized RF log retains recent rounds, marks the export as partial and stays intact', async () => {
  const { rf, log } = await setup();
  const file = join(rf, 'rf-test-2026-12-15_01-01-01.000Z-123-45.jsonl');
  const time = new Date().toISOString();
  const row = jsonl([
    {
      event: 'rf_round',
      time,
      guide_step: 1,
      forward: { received: 25, rssi_dbm: -32 },
      text: 'secret'.repeat(100),
    },
  ]);
  const data =
    row.repeat(6200) +
    jsonl([{ event: 'test_finished', stage: 'STOPPED', time }]);
  await writeFile(file, data);
  const result = await log.archive();
  assert.equal(result.partial, true);
  const content = unpack(result.bytes)['rf-tests/run-1.jsonl'];
  assert.match(content, /STOPPED/);
  assert.doesNotMatch(content, /secret/);
  assert.equal((await readFile(file)).length, data.length);
});

test('pairing steps survive large server logs without leaking command arguments', async () => {
  const { debug, log } = await setup();
  const time = new Date().toISOString();
  const date = time.slice(0, 10);
  const step = {
    time,
    event: 'pair.step',
    command: 'verify',
    result: 'saved',
    slot: 0,
    trackerMHz: 2400,
    receiverMHz: 2484,
    trackerChannel: 0,
    receiverChannel: 84,
    canTune: false,
    canAdd: true,
    sameReceiver: true,
    request_id: 78,
    hardwareId: 'ABCDEF123456',
    raw: 'set abcdef12345600fe',
    pairedDevices: ['ABCDEF123456'],
    pairCode: 'abcdef12345600fe',
  };
  await writeFile(join(debug, 'pair-' + date + '.jsonl'), jsonl([step]));
  await writeFile(
    join(debug, 'server-' + date + '.jsonl'),
    ' '.repeat(5 * 1024 * 1024) + '\n'
  );
  const files = unpack((await log.archive()).bytes);
  const line = files['timeline.jsonl'];
  assert.doesNotMatch(line, /abcdef123456|pairCode|pairedDevices/i);
  const row = JSON.parse(line);
  assert.equal(row.hardwareId, 'device-1');
  for (const key of [
    'slot',
    'trackerMHz',
    'receiverMHz',
    'trackerChannel',
    'receiverChannel',
    'canTune',
    'canAdd',
    'sameReceiver',
    'request_id',
    'command',
    'result',
  ]) {
    assert.equal(row[key], step[key]);
  }
});
