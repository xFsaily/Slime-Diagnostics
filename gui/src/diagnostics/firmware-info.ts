export interface FirmwareInfo {
  board?: string;
  soc?: string;
  bootloader?: string;
  target?: string;
  firmware?: string;
  commit?: string;
  buildTime?: string;
  branch?: string;
  imu?: string;
  magnetometer?: string;
  uptime?: string;
  trackerId?: string;
  deviceAddress?: string;
  receiverAddress?: string;
  rfChannel?: string;
  channelFrequency?: string;
  rfInit?: 'unchecked' | 'ok' | 'failed' | 'off';
  rfDetail?: string;
  rfCounters?: {
    invalid: number;
    rejectedAck: number;
    crc: number;
    overflow: number;
    fifoFull: number;
  };
  battery?: string;
  pairedDevices?: string[];
  rawOutput?: string;
}

export function isRfTestFirmware(fields?: FirmwareInfo | null) {
  return /\bRF-Test\b/i.test(fields?.firmware ?? '');
}

// The USB product is only a display hint while waiting for a serial read.
// A fresh firmware report wins if Windows still shows the previous product.
export function trackerCardProduct(
  fields?: FirmwareInfo | null,
  usbProductName?: string
) {
  const product = 'SlimeVR SuperMini RF Test';
  const usbTest = usbProductName?.trim() === product;
  const rfTest = isRfTestFirmware(fields);
  if (rfTest || (usbTest && !fields?.firmware)) {
    return { rfTest, fixedName: true, name: product };
  }
  return { rfTest, fixedName: false, name: usbTest ? undefined : usbProductName };
}

export function firmwareImuModel(fields?: FirmwareInfo | null) {
  const model = fields?.imu?.split('|')[0].trim();
  if (!model || /^(?:none|unknown|n\/a|[-—]+)$/i.test(model)) return;
  return model;
}

export function magnetometerInfo(raw?: string) {
  const value = raw?.trim();
  if (!value) return;
  const parts = value.match(/^(.*?)\s*\((enabled|disabled)\)$/i);
  const state = parts?.[2] ?? value.match(/^(enabled|disabled)$/i)?.[1];
  const model = parts?.[1].trim() ?? (state ? undefined : value);
  const enabled = state ? state.toLowerCase() === 'enabled' : undefined;
  // An explicit state alone (or a model alone) is insufficient for a write.
  const switchable =
    enabled !== undefined && !!model && /\d/.test(model) && /^[\w.-]+$/.test(model);
  return { model, enabled, switchable };
}

export function radioChannel(fields: FirmwareInfo): number | undefined {
  const rf = fields.rfChannel?.trim().match(/^(\d{1,3})(?:\s+\([^)]*\))?$/);
  if (rf && Number(rf[1]) <= 100) return Number(rf[1]);
  const mhz = fields.channelFrequency?.trim().match(/^(\d{4})\s*(?:MHz)?$/i);
  if (!mhz) return;
  const channel = Number(mhz[1]) - 2400;
  return channel >= 0 && channel <= 100 ? channel : undefined;
}

export function formatChannel(channel: number) {
  return String(channel) + ' (' + (2400 + channel) + ' MHz)';
}

type TextField = keyof Omit<FirmwareInfo, 'pairedDevices' | 'rfInit' | 'rfCounters'>;
const firmwareLabels = new Map<string, TextField>([
  ['board', 'board'],
  ['soc', 'soc'],
  ['bootloader', 'bootloader'],
  ['target', 'target'],
  ['imu', 'imu'],
  ['magnetometer', 'magnetometer'],
  ['device address', 'deviceAddress'],
  ['receiver address', 'receiverAddress'],
  ['rf channel', 'rfChannel'],
  ['channel frequency', 'channelFrequency'],
]);

export function parseFirmwareReadout(rawOutput: string): FirmwareInfo | null {
  const fields: FirmwareInfo = {};
  let section = 'info';
  let uptime: string | undefined;
  let pairedDevices: string[] | undefined;

  // Preserve the original console output for inspection. Strip terminal colours
  // only for parsing (some bridges also use CR-only line endings).
  const clean = rawOutput.replaceAll(
    new RegExp(String.fromCharCode(27) + '\\[[0-?]*[ -/]*[@-~]', 'g'),
    ''
  );
  for (const rawLine of clean.split(/\r\n?|\n/)) {
    const line = rawLine.trim();
    const command = line.match(/^> (info|uptime|list)$/);
    if (command) {
      section = command[1];
      continue;
    }
    if (
      section === 'uptime' ||
      (section === 'info' && /^Uptime:/i.test(line) && isRfTestFirmware(fields))
    ) {
      const duration = line.match(
        /^Uptime:\s*(?:(\d+)\.)?(\d+):([0-5]\d):([0-5]\d)(?=[.,\s]|$)/i
      );
      if (duration) {
        const [, days, hours, minutes, seconds] = duration;
        const totalHours = 24 * Number(days ?? 0) + Number(hours);
        uptime = [String(totalHours).padStart(2, '0'), minutes, seconds].join(':');
      } else if (isRfTestFirmware(fields)) {
        const ms = line.match(/^Uptime:\s*(\d{1,15}) ms$/i);
        if (ms) {
          const seconds = Math.floor(Number(ms[1]) / 1000);
          uptime = [
            Math.floor(seconds / 3600),
            Math.floor(seconds / 60) % 60,
            seconds % 60,
          ]
            .map((n) => String(n).padStart(2, '0'))
            .join(':');
        }
      }
      continue;
    }
    if (section === 'list') {
      if (/^Stored devices:\s*$/i.test(line)) pairedDevices = [];
      if (/^[0-9a-f]{12}$/i.test(line)) pairedDevices?.push(line.toUpperCase());
      continue;
    }

    const version =
      line.match(/^(SlimeVR[-\w]*\s+v?\d[\w.+-]*)(?:\s|$)/i) ??
      line.match(/^Firmware:\s*(\S.*?)(?=\s+\(Commit\b|$)/i);
    if (version) {
      fields.firmware = version[1];
      const commit = line.match(/\bCommit\s+([0-9a-f]{7,40}(?:-dirty)?)\b/i);
      const build = line.match(/\bBuild\s+([^)]+)\)/i);
      if (commit) fields.commit = commit[1];
      if (build) fields.buildTime = build[1].trim();
      continue;
    }

    if (isRfTestFirmware(fields) && line.startsWith('RF INFO ')) {
      const status = line.match(/\binit=(unchecked|ok|failed)\b/)?.[1];
      if (line.includes(' radio=off')) fields.rfInit = 'off';
      else if (status === 'unchecked' || status === 'ok' || status === 'failed')
        fields.rfInit = status;
      fields.rfDetail = line.match(/\bdetail=(-?\d+)\b/)?.[1];
      fields.rfChannel ??= line.match(/\bchannel=(\d{1,3})\b/)?.[1];
      continue;
    }
    if (isRfTestFirmware(fields) && line.startsWith('RF Counters: ')) {
      const stats = line.match(
        /^RF Counters: invalid=(\d+) rejected_ack=(\d+) crc=(\d+) overflow=(\d+) fifo_full=(\d+)$/
      );
      if (stats) {
        const values = stats.slice(1).map(Number);
        if (values.every((v) => v <= 0xffffffff)) {
          const [invalid, rejectedAck, crc, overflow, fifoFull] = values;
          fields.rfCounters = { invalid, rejectedAck, crc, overflow, fifoFull };
        }
      }
      continue;
    }
    const entry = line.match(/^([^:]+):\s*(\S.*)$/);
    if (!entry) continue;
    const name = entry[1].trim().toLowerCase();
    const value = entry[2];
    const field = firmwareLabels.get(name);
    if (field) {
      fields[field] = value;
    } else if (name === 'commit' && /^[0-9a-f]{7,40}(?:-dirty)?$/i.test(value)) {
      fields.commit = value;
    } else if (name === 'build') {
      fields.buildTime = value;
    } else if (name === 'repo') {
      const branch = value.match(/\|\s*Branch:\s*(\S.*)$/i)?.[1];
      if (branch && branch.toLowerCase() !== 'unknown') fields.branch = branch;
    } else if (name === 'tracker id' && /^\d+$/.test(value)) {
      fields.trackerId = value;
    } else if (name === 'battery') {
      const battery = value.match(/^(\d+(?:\.\d+)?%|\d+\s+mV)(?=\s|$)/i);
      if (battery) fields.battery = battery[1];
    }
  }

  return Object.keys(fields).length || pairedDevices
    ? { ...fields, uptime, pairedDevices, rawOutput }
    : null;
}
