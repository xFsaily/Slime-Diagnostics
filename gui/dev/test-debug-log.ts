import {
  appendFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Zip, ZipDeflate } from 'fflate';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { deepArchive } from './deep-archive.mjs';
import { diagnosticGuide } from './log-guide.mjs';

type Row = Record<string, unknown>;
const day = 86_400_000;
const MiB = 1024 * 1024;
const captureName =
  /^deep-(\d{13})-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl\.gz$/i;
const healthColumns =
  'pose_count pose_age_ms max_gap_ms rssi_min_dbm rssi_max_dbm rotation_delta_deg accel_delta_ms2 hid_reports rx_trackers rx_reports rx_poses rot_x_deg rot_y_deg rot_z_deg accel_x_ms2 accel_y_ms2 accel_z_ms2 mag_x_mg mag_y_mg mag_z_mg mag_mg battery_remaining_s windows_hit windows_missed yaw_correction_deg filter_delta_deg stay_locked locked_error_deg center_error_deg neighbor_error_deg'.split(
    ' '
  );
const numbers = new Set([
  ...healthColumns,
  ...'mount_fix_x_deg mount_fix_y_deg mount_fix_z_deg filter_amount drift_amount drift_max_resets button_code'.split(
    ' '
  ),
  ...'slot trackerMHz receiverMHz suppressed request_id elapsed_ms guide_step remaining_ms channel tx_dbm run first_run baud bytes reports peers activePeers product code trackerChannel receiverChannel ports receivers drives count size step completed pose good total sent received lost loss_pct rssi_dbm startAddress endAddress sensor tracker_id tps ping_ms battery_pct voltage_v temperature_c sleep_at_ms mount_x_deg mount_y_deg mount_z_deg uptime_s previous_uptime_s'.split(
    ' '
  ),
]);
const flags = new Set(
  'canAdd canTune sameReceiver receiverSeen otherReceiver slotConflict automatic receiver referenceB dtr rts ack_rssi calibrated drift_requested drift_active drift_allowed drift_prediction hide_yaw_correction stay_enabled'.split(
    ' '
  )
);
const identifiers = new Set(['serial', 'serial_a', 'serial_b', 'hardwareId', 'device']);
const tags = new Set(
  'mode stage status previous error area board mcu mag reason command action grade result stop_reason role signal position filter_mode'.split(
    ' '
  )
);
const firmware = /^(?:SlimeVR[-a-z0-9_]* )?v?\d[0-9a-z.+_-]{0,52}$/i;
type Alias = (value: string) => string;
const wireNames = new Map([
  ['uptimeSeconds', 'uptime_s'],
  ['requestId', 'request_id'],
  ['portB', 'port_b'],
  ['serialA', 'serial_a'],
  ['serialB', 'serial_b'],
]);

// Rebuild the record from selected fields. No free-form text, file paths,
// command arguments, names or serialized error objects go into support files.
function fields(row: Row, alias?: Alias) {
  const data: Row = {};
  for (const [name, value] of Object.entries(row)) {
    // Keep the wire format aligned with the server's existing RF logs.
    const key = wireNames.get(name) ?? name;
    if (numbers.has(key) && Number.isFinite(value)) data[key] = value;
    if (flags.has(key) && typeof value === 'boolean') data[key] = value;
    if (typeof value !== 'string') continue;
    if (identifiers.has(key) && /^(?:[a-f0-9]{12}|[a-f0-9]{16})$/i.test(value))
      data[key] = alias ? alias(value.toUpperCase()) : value.toUpperCase();
    if (/^(port|port_b|error_port)$/.test(key) && /^COM[1-9]\d{0,5}$/i.test(value))
      data[key] = value;
    if (tags.has(key) && /^[a-z][a-z0-9_-]{0,47}$/i.test(value)) data[key] = value;
    if ((key === 'version' || key === 'receiverVersion') && firmware.test(value))
      data[key] = value;
    if (key === 'imu' && /^[a-z0-9_-]{1,24}$/i.test(value)) data[key] = value;
    if (key === 'firmware_date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) data[key] = value;
    if (
      key === 'target' &&
      /^[\w-]+\/nrf52840(?:\/[\w-]+)?$/i.test(value) &&
      value.length < 100
    )
      data[key] = value;
  }
  return data;
}

function object(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clean(row: unknown, alias: Alias, since: number) {
  if (
    !object(row) ||
    typeof row.event !== 'string' ||
    !/^[a-z][a-z._]{0,48}$/.test(row.event) ||
    typeof row.time !== 'string' ||
    !(Date.parse(row.time) >= since)
  )
    return;
  const data: Row = {
    time: new Date(row.time).toISOString(),
    event: row.event,
    ...fields(row, alias),
  };
  for (const key of ['board_a', 'board_b', 'forward', 'return', 'a_to_b', 'b_to_a']) {
    const value = row[key];
    if (object(value)) data[key] = fields(value, alias);
  }
  if (row.event === 'radio_info' && object(row.fields)) {
    const info = row.fields;
    data.fields = fields(
      {
        device: info.device,
        channel: Number(info.channel),
        tx_dbm: Number(info.tx_dbm),
      },
      alias
    );
  }
  if (
    (row.event === 'rf_diagnostics' || row.event === 'rf_selftest') &&
    object(row.fields)
  ) {
    const safe: Row = {};
    for (const key of [
      'run',
      'invalid',
      'rejected_ack',
      'crc',
      'overflow',
      'fifo_full',
      'detail',
    ]) {
      const raw = row.fields[key];
      if (typeof raw !== 'string' || !/^-?\d{1,10}$/.test(raw)) continue;
      const n = Number(raw);
      if (
        key === 'detail'
          ? n >= -2147483648 && n <= 2147483647
          : n >= 0 && n <= 4294967295
      )
        safe[key] = n;
    }
    for (const key of ['role', 'status', 'chip', 'usb', 'radio']) {
      const raw = row.fields[key];
      if (
        typeof raw === 'string' &&
        /^(ping|echo|tx|rx|ok|off|failed|stopped|overflow|timeout|radio_error|usb_closed)$/.test(
          raw
        )
      )
        safe[key] = raw;
    }
    data.fields = safe;
  }
  return data;
}

async function files(
  folder: string,
  allowed: RegExp,
  since: number,
  onSkipped?: () => void
) {
  try {
    const dir = await lstat(folder);
    if (!dir.isDirectory() || dir.isSymbolicLink()) return [];
    const matches = [];
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !allowed.test(entry.name)) continue;
      const path = join(folder, entry.name);
      const stat = await lstat(path).catch((error) => {
        // Exports can report skipped files. Storage totals must be complete.
        if (error.code !== 'ENOENT') {
          if (!onSkipped) throw error;
          onSkipped();
        }
        return undefined;
      });
      if (stat?.isFile() && stat.mtimeMs >= since)
        matches.push({ path, size: stat.size, time: stat.mtimeMs });
    }
    return matches.sort((a, b) => b.time - a.time);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

// Match the same legacy files and sample/index pairs as TrackerLogRetention.kt.
// Never accept a filename or directory from the renderer.
async function trackerLogFiles(directory: string) {
  const entries = await files(
    directory,
    /^(?:trackers-\d{4}-\d{2}-\d{2}|(?:trackers|tracker-devices)-\d{4}-\d{2}-\d{2}_\d{13}_\d{1,20})\.jsonl$/,
    0
  );
  return entries.filter(({ path }) => {
    const date = basename(path).match(/\d{4}-\d{2}-\d{2}/)?.[0];
    if (!date || !Number.isFinite(Date.parse(date))) return false;
    return new Date(date).toISOString().slice(0, 10) === date;
  });
}

// TrackerSampleLog.kt stores one profile index per session and UTC day.
// Number profiles again inside a ZIP so two sessions can both use local ID 1.
const baseColumns =
  'time,profile,hardwareId,status,tps,rssi_dbm,received,lost,loss_pct,battery_pct,voltage_v,temperature_c,ping_ms,calibrated'.split(
    ','
  );
const csvColumns = [...baseColumns, ...healthColumns];
// v4 replaces nulls with a base-36 presence mask after status. Do not use
// JS bitwise operators here: the two angle and two window fields exceed 32 bits.
const metricCount = csvColumns.length - 4;
function expandSample(row: unknown): unknown {
  if (!Array.isArray(row) || typeof row[3] !== 'string') return row;
  const key = row[3];
  if (row.length > metricCount + 4 || !/^[0-9a-z]{1,11}$/.test(key)) return null;
  let mask = Number.parseInt(key, 36);
  if (!Number.isSafeInteger(mask) || mask >= 2 ** metricCount) return null;
  const values = [row[0], row[1], row[2]];
  let cursor = 4;
  for (let i = 0; i < metricCount; i++) {
    if (mask % 2) {
      if (row[cursor] == null) return null;
      values.push(row[cursor++]);
    } else {
      values.push(null);
    }
    mask = Math.floor(mask / 2);
  }
  return cursor === row.length ? values : null;
}
function compactSample(
  value: unknown
): value is [number, number, string, ...unknown[]] {
  if (
    !Array.isArray(value) ||
    value.length < 11 ||
    value.length > csvColumns.length - 1 ||
    !Number.isSafeInteger(value[0]) ||
    value[0] <= 0 ||
    value[0] > 8640000000000000 ||
    !Number.isSafeInteger(value[1]) ||
    (value[2] !== 'OK' && value[2] !== 'BUSY')
  )
    return false;
  for (let i = 3; i < value.length; i++) {
    if (
      value[i] !== null &&
      !(i === 12 ? typeof value[i] === 'boolean' : Number.isFinite(value[i]))
    )
      return false;
  }
  return true;
}

async function profileIndex(path: string, budget: number) {
  const profiles = new Map<number, Row>();
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > budget)
    throw new Error('Invalid tracker index');
  const handle = await open(path, 'r');
  let skipped = 0;
  try {
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    for (const line of buffer.toString('utf8', 0, bytesRead).split('\n')) {
      if (!line.trim()) continue;
      try {
        const info = JSON.parse(line);
        if (
          object(info) &&
          typeof info.profile === 'number' &&
          Number.isSafeInteger(info.profile) &&
          !profiles.has(info.profile)
        ) {
          profiles.set(info.profile, info);
          continue;
        }
      } catch {
        // A partially written last profile need not invalidate earlier samples.
      }
      skipped++;
    }
  } finally {
    await handle.close();
  }
  return { profiles, skipped, bytes: stat.size };
}

export function createDebugLog(
  logs: string,
  source: 'desktop' | 'preview',
  workerPath?: string
) {
  const directory = join(logs, 'test-debug');
  const deepDir = join(directory, 'deep-debug');
  const settings = join(directory, 'tracker-retention-days.txt');
  const monitorSetting = join(directory, 'tracker-monitor-enabled.txt');
  let writes = Promise.resolve();
  let exporting = false;
  const uptime = new Map<string, number>();
  let clearing = false;

  async function trackerLogStorage(action: 'usage' | 'clear') {
    if (action !== 'clear' && action !== 'usage')
      throw new RangeError('Invalid tracker log action');
    const clear = action === 'clear';
    if (clear && (exporting || clearing)) throw new Error('Log operation in progress');
    if (clear) clearing = true;
    try {
      let entries = await trackerLogFiles(directory);
      let removedBytes = 0;
      let partial = false;
      if (clear) {
        // Snapshot before deleting. New sessions created by the server during
        // this operation must survive, including their device index.
        for (const index of [false, true]) {
          for (const { path } of entries) {
            const name = basename(path);
            if (name.startsWith('tracker-devices-') !== index) continue;
            try {
              if (index) {
                const samples = join(
                  directory,
                  name.replace(/^tracker-devices-/, 'trackers-')
                );
                const exists = await lstat(samples).then(
                  () => true,
                  (error) => {
                    if (error.code === 'ENOENT') return false;
                    throw error;
                  }
                );
                if (exists) {
                  partial = true;
                  continue;
                }
              }
              const stat = await lstat(path);
              if (!stat.isFile() || stat.isSymbolicLink()) continue;
              await unlink(path);
              removedBytes += stat.size;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') partial = true;
            }
          }
        }
        entries = await trackerLogFiles(directory);
      }
      return {
        bytes: entries.reduce((total, file) => total + file.size, 0),
        files: entries.length,
        removedBytes,
        partial,
      };
    } finally {
      if (clear) clearing = false;
    }
  }

  // Shared with TrackerLogRetention.kt. Atomic replacement keeps the server
  // from reading a partly typed or truncated value during a settings update.
  async function trackerRetention(days?: number): Promise<number> {
    if (days === undefined) {
      try {
        const stat = await lstat(settings);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32)
          throw new Error('Invalid tracker retention file');
        const value = (await readFile(settings, 'utf8')).trim();
        if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647)
          throw new Error('Invalid tracker retention period');
        return Number(value);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 7;
        throw error;
      }
    }
    if (!Number.isInteger(days) || days < 1 || days > 2147483647)
      throw new RangeError('Invalid tracker retention period');
    await saveSetting(settings, String(days));
    return days;
  }

  async function deepState() {
    const path = join(directory, 'deep-state.json');
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.size > 4096) throw new Error('Invalid capture state');
      const value = JSON.parse(await readFile(path, 'utf8'));
      if (
        !object(value) ||
        typeof value.instance !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(value.instance)
      )
        throw new Error('Invalid capture state');
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }

  let commanding = false;
  let deepBusy: 'clear' | 'export' | undefined;

  async function deepSnapshot() {
    const parent = await lstat(directory).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (parent && !parent.isDirectory()) throw new Error('Invalid log directory');
    const all = await files(deepDir, captureName, 0);
    // Java creates a new file before publishing the next atomic state. Only
    // operate on captures known to predate that state and never on its writer.
    const state = await deepState();
    if (
      state &&
      (typeof state.running !== 'boolean' ||
        typeof state.time !== 'number' ||
        (state.running &&
          (typeof state.file !== 'string' || !captureName.test(state.file))))
    )
      throw new Error('Unknown active recording');
    const active = state?.running ? String(state.file).toLowerCase() : '';
    const published = state ? Number(state.time) : Infinity;
    const ready = all.filter(({ path }) => {
      const name = basename(path);
      return (
        name.toLowerCase() !== active &&
        Number(captureName.exec(name)?.[1]) <= published
      );
    });
    return {
      ready,
      usage: {
        bytes: all.reduce((sum, file) => sum + file.size, 0),
        files: all.length,
        ready: ready.length,
        removedBytes: 0,
        partial: false,
      },
    };
  }

  async function deepStorage(action: 'usage' | 'clear') {
    if (action === 'usage') return (await deepSnapshot()).usage;
    if (action !== 'clear') throw new RangeError('Invalid deep log action');
    if (commanding || deepBusy) throw new Error('Deep logs busy');
    deepBusy = 'clear';
    try {
      const { ready } = await deepSnapshot();
      let removedBytes = 0;
      let partial = false;
      for (const file of ready) {
        try {
          const stat = await lstat(file.path);
          if (
            !stat.isFile() ||
            stat.size !== file.size ||
            stat.mtimeMs !== file.time ||
            !(await lstat(deepDir)).isDirectory() ||
            !(await lstat(directory)).isDirectory()
          ) {
            partial = true;
            continue;
          }
          await unlink(file.path);
          removedBytes += file.size;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') partial = true;
        }
      }
      return { ...(await deepSnapshot()).usage, removedBytes, partial };
    } finally {
      deepBusy = undefined;
    }
  }

  async function withDeepArchive<T>(
    consume: (
      name: string,
      files: number,
      stream: AsyncIterable<Uint8Array>
    ) => Promise<T>
  ) {
    if (commanding || deepBusy) throw new Error('Deep logs busy');
    deepBusy = 'export';
    try {
      const { ready } = await deepSnapshot();
      if (!ready.length) throw new Error('No saved recordings');
      const stamp = new Date().toISOString().replace(/:/g, '-');
      const name =
        'Slime-Diagnostics-Deep-' + stamp + '-' + randomUUID().slice(0, 8) + '.zip';
      return await consume(name, ready.length, deepArchive(ready));
    } finally {
      deepBusy = undefined;
    }
  }

  async function deepCapture(action: 'status' | 'start' | 'stop') {
    if (!['status', 'start', 'stop'].includes(action))
      throw new RangeError('Invalid capture action');
    let state = await deepState();
    if (action !== 'status') {
      if (
        !state ||
        state.closed ||
        commanding ||
        (deepBusy === 'clear' && action === 'start')
      )
        throw new Error('Capture unavailable');
      commanding = true;
      try {
        const id = randomUUID();
        const instance = state.instance;
        await saveSetting(
          join(directory, 'deep-request.json'),
          JSON.stringify({ instance, id, time: Date.now(), action })
        );
        // Never report a successful start or stop until the server acknowledges it.
        for (let step = 0; step < 40; step++) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          state = await deepState();
          if (!state || state.instance !== instance || state.closed || state.ack === id)
            break;
        }
        if (!state || state.ack !== id || state.instance !== instance)
          throw new Error('Capture did not acknowledge');
      } finally {
        commanding = false;
      }
    }
    const count = (key: string) =>
      typeof state?.[key] === 'number' ? Number(state[key]) : 0;
    let name =
      typeof state?.file === 'string' && captureName.test(state.file) ? state.file : '';
    if (name && !state?.running) {
      const saved = await lstat(join(deepDir, name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!saved?.isFile()) name = '';
    }
    const stale = state?.running === true && Date.now() - count('time') > 7000;
    return {
      available: !!state && !state.closed,
      running: state?.running === true,
      error: stale
        ? 'stale'
        : state?.error === 'space'
          ? 'space'
          : state?.error
            ? 'write'
            : '',
      bytes: count('bytes'),
      reports: count('reports'),
      frames: count('frames'),
      dropped: count('dropped'),
      elapsed: count('seconds'),
      path: join(deepDir, name),
    };
  }

  async function trackerMonitoring(enabled?: boolean): Promise<boolean> {
    if (enabled === undefined) {
      try {
        const stat = await lstat(monitorSetting);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16)
          throw new Error('Invalid monitoring preference');
        const text = (await readFile(monitorSetting, 'utf8')).trim();
        if (text !== 'true' && text !== 'false')
          throw new Error('Invalid monitoring preference');
        return text === 'true';
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
        throw error;
      }
    }
    if (typeof enabled !== 'boolean')
      throw new RangeError('Invalid monitoring preference');
    await saveSetting(monitorSetting, String(enabled));
    return enabled;
  }

  async function saveSetting(path: string, value: string) {
    await mkdir(directory, { recursive: true });
    if (!(await lstat(directory)).isDirectory())
      throw new Error('Invalid tracker log directory');
    const temp = path + '.' + randomUUID() + '.tmp';
    await writeFile(temp, value + '\n', { flag: 'wx' });
    try {
      await rename(temp, path);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
  }

  function record(row: unknown) {
    if (
      !object(row) ||
      typeof row.event !== 'string' ||
      !/^[a-z]+[.][a-z_]{1,36}$/.test(row.event)
    )
      return Promise.reject(new Error('Invalid diagnostic event'));
    const time = new Date().toISOString();
    const data = fields(row);
    let line = JSON.stringify({ time, event: row.event, ...data }) + '\n';
    // Compare two actual info/uptime replies. A disconnect alone proves nothing.
    const id = data.hardwareId ?? data.serial;
    if (
      typeof id === 'string' &&
      typeof data.uptime_s === 'number' &&
      data.uptime_s >= 0
    ) {
      const prior = uptime.get(id);
      if (prior !== undefined && data.uptime_s < prior) {
        line +=
          JSON.stringify({
            time,
            event: 'tracker.restart_suspected',
            hardwareId: data.hardwareId,
            serial: data.serial,
            previous_uptime_s: prior,
            uptime_s: data.uptime_s,
            reason: 'uptime_decreased',
          }) + '\n';
      }
      uptime.set(id, data.uptime_s);
    }
    const next = writes.then(async () => {
      await mkdir(directory, { recursive: true });
      await appendFile(
        join(directory, 'app-' + time.slice(0, 10) + '.jsonl'),
        line,
        'utf8'
      );
    });
    writes = next.catch(() => {});
    return next;
  }

  async function archive(sink?: (part: Uint8Array) => Promise<void>) {
    if (exporting || clearing) throw new Error('Log operation in progress');
    exporting = true;
    try {
      await writes;
      const now = Date.now();
      const since = now - 7 * day;
      const retention = await trackerRetention().catch(() => 7);
      const trackerSince = Math.max(0, (Math.floor(now / day) - retention + 1) * day);
      const aliases = new Map<string, string>();
      const alias: Alias = (id) => {
        if (!aliases.has(id)) aliases.set(id, 'device-' + (aliases.size + 1));
        return aliases.get(id)!;
      };
      const output: Record<string, Uint8Array> = {};
      const timeline: Row[] = [];
      const trackerDays: string[] = [];
      const chunks: Uint8Array[] = [];
      const zip = new Zip((err, chunk) => {
        if (err) throw err;
        chunks.push(chunk);
      });
      async function flush() {
        if (sink && chunks.length) {
          const batch = Buffer.concat(chunks);
          chunks.length = 0;
          await sink(batch);
        }
      }
      const devices: string[] = [];
      let compactCount = 0;
      let firstSample: number | undefined;
      let lastSample: number | undefined;
      const trackerBudget = 1024 * MiB;
      let indexBudget = 16 * MiB;
      let samples = 0;
      let truncated = 0,
        skipped = 0,
        tests = 0;
      // Bound the input, including an active multi-hour RF run. Read the
      // newest data first and tolerate partial lines during writes.
      for (const kind of ['pair', 'events', 'rf', 'trackers']) {
        const rf = kind === 'rf';
        const trackers = kind === 'trackers';
        const cutoff = trackers ? trackerSince : since;
        let budget = (kind === 'pair' ? 4 : kind === 'events' ? 8 : 16) * MiB;
        const pattern = rf
          ? /^rf-test-[0-9TZ._-]+\.jsonl$/
          : trackers
            ? /^trackers-\d{4}-\d{2}-\d{2}\.jsonl$/
            : kind === 'pair'
              ? /^pair-\d{4}-\d{2}-\d{2}\.jsonl$/
              : /^(app|server)-\d{4}-\d{2}-\d{2}\.jsonl$/;
        const candidates = await files(
          rf ? join(logs, 'rf-tests') : directory,
          pattern,
          cutoff,
          () => {
            skipped++;
          }
        );
        // Sort by UTC day and session start. On the upgrade day, '_' must sort
        // after the legacy '.' regardless of the user's locale.
        if (trackers)
          candidates.sort((a, b) => (a.path < b.path ? 1 : a.path > b.path ? -1 : 0));
        for (const file of candidates) {
          const length = Math.min(file.size, budget, trackers ? 16 * MiB : 4 * MiB);
          if (length < file.size) truncated++;
          if (!length) continue;
          budget -= length;
          const handle = await open(file.path, 'r').catch(() => undefined);
          if (!handle) {
            skipped++;
            continue;
          }
          const buffer = Buffer.alloc(length);
          let bytesRead = 0;
          try {
            while (bytesRead < length) {
              const chunk = await handle.read(
                buffer,
                bytesRead,
                length - bytesRead,
                file.size - length + bytesRead
              );
              if (!chunk.bytesRead) break;
              bytesRead += chunk.bytesRead;
            }
          } catch {
            skipped++;
            continue;
          } finally {
            await handle.close();
          }
          if (bytesRead < length) truncated++;
          const lines = buffer.toString('utf8', 0, bytesRead).split('\n');
          if (length < file.size) lines.shift();
          const run: string[] = [];
          for (const line of lines) {
            if (!line.trim()) continue;
            let entry;
            try {
              entry = clean(JSON.parse(line), alias, cutoff);
            } catch {
              skipped++;
              continue;
            }
            if (!entry) continue;
            if (trackers) {
              if (entry.event === 'tracker.sample') run.push(JSON.stringify(entry));
            } else if (rf) {
              if (entry.event !== 'serial_rx' && entry.event !== 'serial_tx')
                run.push(JSON.stringify(entry));
            } else timeline.push(entry);
          }
          if (trackers && run.length) {
            samples += run.length;
            trackerDays.unshift(run.join('\n') + '\n');
          } else if (rf && run.length)
            output['rf-tests/run-' + ++tests + '.jsonl'] = Buffer.from(
              run.join('\n') + '\n'
            );
        }
      }
      timeline.sort((a, b) => String(a.time).localeCompare(String(b.time)));
      if (samples) output['trackers.jsonl'] = Buffer.from(trackerDays.join(''));
      // Take a fixed size snapshot, select the newest sessions, then stream
      // oldest first. Never build a multi-day CSV or all its parsed rows in RAM.
      const sessions = await files(
        directory,
        /^trackers-\d{4}-\d{2}-\d{2}_\d{13}_\d{1,20}\.jsonl$/,
        trackerSince,
        () => {
          skipped++;
        }
      );
      sessions.sort((a, b) => (a.path < b.path ? 1 : a.path > b.path ? -1 : 0));
      let remaining = trackerBudget;
      const selected = sessions
        .map((file) => {
          const length = Math.min(remaining, file.size);
          if (length < file.size) truncated++;
          remaining -= length;
          return { ...file, length };
        })
        .reverse();
      let csv: ZipDeflate | undefined;
      for (const file of selected) {
        if (!file.length) continue;
        const index = await profileIndex(
          join(
            directory,
            basename(file.path).replace(/^trackers-/, 'tracker-devices-')
          ),
          indexBudget
        ).catch(() => null);
        if (!index) {
          skipped++;
          continue;
        }
        skipped += index.skipped;
        indexBudget -= index.bytes;
        const ids = new Map<number, { profile: number; hardwareId: unknown }>();
        const handle = await open(file.path, 'r').catch(() => undefined);
        if (!handle) {
          skipped++;
          continue;
        }
        try {
          let offset = file.size - file.length;
          let discard = offset > 0;
          let carry = '';
          const buffer = Buffer.alloc(128 * 1024);
          while (offset < file.size) {
            const read = await handle
              .read(buffer, 0, Math.min(buffer.length, file.size - offset), offset)
              .catch(() => null);
            if (!read?.bytesRead) {
              truncated++;
              break;
            }
            offset += read.bytesRead;
            // Read both dense legacy rows and independently decodable sparse rows.
            const lines = (carry + buffer.toString('utf8', 0, read.bytesRead)).split(
              '\n'
            );
            carry = lines.pop() ?? '';
            if (discard && lines.length) {
              lines.shift();
              discard = false;
            }
            if (carry.length > 8192) {
              if (!discard) skipped++;
              carry = '';
              discard = true;
            }
            if (offset === file.size && !discard && carry) lines.push(carry);
            const batch: string[] = [];
            for (const line of lines) {
              if (!line.trim()) continue;
              let row: unknown;
              try {
                row = expandSample(JSON.parse(line));
              } catch {
                skipped++;
                continue;
              }
              if (!compactSample(row)) {
                skipped++;
                continue;
              }
              if (row[0] < trackerSince) continue;
              let ref = ids.get(row[1]);
              if (!ref) {
                const original = index.profiles.get(row[1]);
                const data = original && fields(original, alias);
                if (!data || (!data.hardwareId && data.tracker_id === undefined)) {
                  skipped++;
                  continue;
                }
                ref = { profile: devices.length + 1, hardwareId: data.hardwareId };
                ids.set(row[1], ref);
                devices.push(JSON.stringify({ profile: ref.profile, ...data }));
              }
              const columns = [
                new Date(row[0]).toISOString(),
                ref.profile,
                ref.hardwareId,
                ...row.slice(2),
              ];
              columns.length = csvColumns.length;
              batch.push(columns.join(','));
              compactCount++;
              firstSample = Math.min(firstSample ?? row[0], row[0]);
              lastSample = Math.max(lastSample ?? row[0], row[0]);
            }
            if (!batch.length) continue;
            if (!csv) {
              csv = new ZipDeflate('trackers.csv', { level: 3 });
              zip.add(csv);
              csv.push(Buffer.from(csvColumns.join(',') + '\n'));
            }
            csv.push(Buffer.from(batch.join('\n') + '\n'));
            await flush();
          }
        } finally {
          await handle.close();
        }
      }
      if (csv) {
        csv.push(new Uint8Array(), true);
        output['tracker-devices.jsonl'] = Buffer.from(devices.join('\n') + '\n');
        await flush();
      }
      output['timeline.jsonl'] = Buffer.from(
        timeline.map((row) => JSON.stringify(row) + '\n').join('')
      );
      const format = compactCount ? 4 : 1;
      Object.assign(output, diagnosticGuide(csvColumns, format));
      output['summary.json'] = Buffer.from(
        JSON.stringify(
          {
            format,
            compact_budget_bytes: trackerBudget,
            compact_first: firstSample && new Date(firstSample).toISOString(),
            compact_last: lastSample && new Date(lastSample).toISOString(),
            source,
            exported: new Date().toISOString(),
            since: new Date(since).toISOString(),
            tracker_since: new Date(trackerSince).toISOString(),
            tracker_retention_days: retention,
            events: timeline.length,
            samples: samples + compactCount,
            tracker_interval_seconds: compactCount || !samples ? 1 : 5,
            tracker_profiles: devices.length,
            legacy_samples: samples,
            legacy_interval_seconds: samples ? 5 : undefined,
            tests,
            identifiers: aliases.size,
            truncated,
            skipped,
            note: 'UTC. Join trackers.csv to tracker-devices.jsonl by profile. Receiver totals (rx_*) appear once per receiver per timestamp. Blank means unknown. Rotation in degrees (YZX), raw acceleration in m/s², magnetic field in mG. windows_hit and windows_missed are the latest nonempty wireless status pair in each interval (0/0 unavailable). yaw_correction_deg is signed Stay Aligned correction. filter_delta_deg is the angle between filter input and output when filtering is active. Legacy samples are in trackers.jsonl. Aliases are local to this ZIP. RF samples omit raw serial data. Oversized files may be truncated.',
          },
          null,
          2
        )
      );
      for (const [filename, data] of Object.entries(output)) {
        const entry = new ZipDeflate(filename, { level: 3 });
        zip.add(entry);
        for (let i = 0; i < data.length; i += 128 * 1024) {
          entry.push(data.subarray(i, i + 128 * 1024));
          await flush();
        }
        entry.push(new Uint8Array(), true);
      }
      zip.end();
      await flush();
      const bytes = Buffer.concat(chunks);
      const name =
        'Slime-Diagnostics-' +
        new Date().toISOString().slice(0, 19).replace(/:/g, '-') +
        'Z-' +
        randomUUID().slice(0, 6) +
        '.zip';
      return { name, bytes, partial: truncated + skipped > 0 };
    } finally {
      exporting = false;
    }
  }
  // Production consumers stream a private, already sanitized ZIP from disk.
  // Keep archive() with no sink available for small in-memory unit tests.
  async function withArchive<T>(
    consume: (path: string, name: string, partial: boolean) => Promise<T>
  ) {
    if (exporting || clearing) throw new Error('Log operation in progress');
    exporting = true;
    const path = join(tmpdir(), 'slime-diagnostics-' + randomUUID() + '.zip');
    let output;
    try {
      await writes;
      output = await open(path, 'wx', 0o600);
      const worker = new Worker(
        workerPath ?? new URL('./test-debug-worker.mjs', import.meta.url),
        {
          workerData: { logs, source, output },
          transferList: [output],
        }
      );
      // Wait for the worker to close the file before downloading it on Windows.
      type Result = { name: string; partial: boolean };
      const result = await new Promise<Result>((resolve, reject) => {
        let report: Result | undefined;
        worker.once('message', (value: Result) => {
          report = value;
        });
        worker.once('error', reject);
        worker.once('exit', (code) => {
          if (code === 0 && report) resolve(report);
          else reject(new Error('Diagnostic export worker exited without a result'));
        });
      });
      return await consume(path, result.name, result.partial);
    } finally {
      exporting = false;
      if (output) {
        await output.close().catch(() => undefined);
        await unlink(path).catch(() => undefined);
      }
    }
  }
  return {
    record,
    archive,
    withArchive,
    trackerRetention,
    trackerLogStorage,
    trackerMonitoring,
    deepCapture,
    deepStorage,
    withDeepArchive,
  };
}
