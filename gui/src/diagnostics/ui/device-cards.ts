/* eslint-disable @dword-design/import-alias/prefer-alias -- The standalone diagnostics tests compile these imports with tsc and run them in Node without Vite's @ alias. */
import type { ReceiverPairings, TrackerReadout } from '../host/tracker-connection';
import {
  type SerialDeviceT,
  SerialDeviceType,
} from '../generated/diagnostics_generated.js';
/* eslint-enable @dword-design/import-alias/prefer-alias */

export const deviceGroups = [
  {
    type: SerialDeviceType.HID_RECEIVER,
    label: 'diagnostics_usb-device-receiver',
    dot: 'bg-blue-300',
    card: 'bg-blue-700 text-white hover:bg-blue-600',
    badge: 'bg-blue-100 text-blue-900',
  },
  {
    type: SerialDeviceType.HID_TRACKER,
    label: 'diagnostics_usb-device-tracker',
    dot: 'bg-purple-100',
    card: 'bg-purple-700 text-white hover:bg-purple-500',
    badge: 'bg-purple-100 text-purple-900',
  },
  {
    type: SerialDeviceType.ESP_TRACKER,
    label: 'diagnostics_usb-device-serial',
    dot: 'bg-background-40',
    card: 'bg-background-80 text-background-10 hover:bg-background-60',
    badge: 'bg-background-40 text-background-90',
  },
];

export function asText(value: string | Uint8Array | null | undefined) {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

type ReceiverConnection = { port: string; serial: string };

export function receiverKey({ port, serial }: ReceiverConnection) {
  return port + '|' + serial;
}

export function selectReceiver<T extends ReceiverConnection>(
  receivers: readonly T[],
  choice?: T
) {
  if (!choice) return receivers.length === 1 ? receivers[0] : undefined;
  // An explicit choice must not transfer to a different device on the same port.
  return receivers.find((receiver) => receiverKey(receiver) === receiverKey(choice));
}

// A missing percentage is different from a real report of an empty battery.
export function wirelessReadings(
  status?: {
    batteryPctEstimate?: number | null;
    batteryVoltage?: number | null;
    rssi?: number | null;
  } | null
) {
  const { batteryPctEstimate: pct, batteryVoltage, rssi } = status ?? {};
  return {
    battery: pct != null && pct >= 0 && pct <= 100 ? Math.round(pct) : undefined,
    charging: (batteryVoltage ?? 0) > 4.3,
    rssi: rssi != null && Number.isFinite(rssi) && rssi < 0 ? rssi : undefined,
  };
}

export function deviceCardInfo(device: SerialDeviceT) {
  const name = typeof device.name === 'string' ? device.name.trim() : '';
  const location = typeof device.port === 'string' ? device.port : '';
  const com = (
    name.match(/(?:^|\()(COM[1-9]\d*)(?:\))?$/i)?.[1] ??
    location.match(/^COM[1-9]\d*$/i)?.[0]
  )?.toUpperCase();
  const description = com
    ? name.replace(/(?:^|\s*\()(COM[1-9]\d*)(?:\))?$/i, '').trim()
    : '';
  const { usbInfo } = device;
  const key = com ?? `${device.type}:${location}:${name}`;
  const usbArrivedAt = asText(usbInfo?.arrivedAt);
  const usbSerialNumber = asText(usbInfo?.serialNumber);
  const arrivalTime = usbArrivedAt ? Date.parse(usbArrivedAt) : NaN;
  return {
    key,
    attachmentKey: JSON.stringify([key, usbSerialNumber, usbArrivedAt]),
    title: com ?? (name || location),
    description: /^(USB\s*串行设备|USB\s+Serial\s+Device)$/i.test(description)
      ? ''
      : description,
    location: location === com ? '' : location,
    com,
    type: device.type,
    usbProductName: asText(usbInfo?.productName),
    usbSerialNumber,
    usbArrivedAt,
    usbArrival: Number.isFinite(arrivalTime) ? arrivalTime : undefined,
    usbDriverProblem: usbInfo?.driverProblem ?? -1,
    usbId:
      usbInfo && usbInfo.vendorId >= 0 && usbInfo.productId >= 0
        ? [usbInfo.vendorId, usbInfo.productId]
            .map((id) => id.toString(16).toUpperCase().padStart(4, '0'))
            .join(':')
        : undefined,
    windowsProperties: usbInfo?.windowsProperties ?? [],
  };
}

type UsbCard = ReturnType<typeof deviceCardInfo>;
export type DeviceCard = Partial<UsbCard> &
  Pick<UsbCard, 'key' | 'attachmentKey' | 'title' | 'type'> & {
    hardwareId?: string;
    firmwareStatus?: string;
    defaultTrackerName?: string;
    fixedName?: boolean;
    rfTest?: boolean;
    customName?: string;
    wireless?: ReturnType<typeof wirelessReadings>;
    readout?: TrackerReadout;
    pairings?: ReceiverPairings;
  };

const cardNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Fixed-width hardware IDs use hexadecimal order. Missing IDs sort last.
function compareIds(left?: string, right?: string) {
  if (!left || !right) return Number(!left) - Number(!right);
  const a = left.toUpperCase();
  const b = right.toUpperCase();
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareCustomNames(a?: string, b?: string) {
  const left = a?.trim() ?? '';
  const right = b?.trim() ?? '';
  return Number(!left) - Number(!right) || cardNames.compare(left, right);
}

export function compareDeviceCards(a: DeviceCard, b: DeviceCard) {
  return (
    Number(!!a.wireless) - Number(!!b.wireless) ||
    compareCustomNames(a.customName, b.customName) ||
    compareIds(a.hardwareId, b.hardwareId) ||
    compareIds(a.usbSerialNumber, b.usbSerialNumber) ||
    cardNames.compare(a.key, b.key)
  );
}

export function selectionKey(device: DeviceCard) {
  return device.type === SerialDeviceType.HID_TRACKER && device.hardwareId
    ? `tracker:${device.hardwareId}`
    : device.key;
}

export function isSmolReceiverCard(device: DeviceCard) {
  return device.type === SerialDeviceType.HID_RECEIVER && device.usbId === '1209:7690';
}

export function deviceNameKey(hardwareId: string, receiver: boolean) {
  return `${receiver ? 'receiver' : 'tracker'}:${hardwareId.toUpperCase()}`;
}

export type DeviceNames = ReadonlyMap<string, string | undefined>;

type ReceiverIdentity = {
  hardwareId?: string;
  customName?: string;
  port?: string;
  serial?: string;
};

export type CurrentPairing = {
  state: 'connected' | 'saved' | 'unpaired' | 'unknown';
  receiver?: ReceiverIdentity;
  otherSource?: ReceiverIdentity;
};

// A freshly saved pairing can precede the first wireless packet from the new
// receiver. Never infer the current pairing from the selected option or COM port.
export function currentPairing(
  savedId: string | undefined,
  sourceSerial: string | undefined,
  receivers: readonly (ReceiverConnection & ReceiverIdentity)[],
  names: DeviceNames,
  sourceHardwareId?: string
): CurrentPairing {
  const source = sourceSerial
    ? receivers.find((r) => r.serial.toUpperCase() === sourceSerial)
    : undefined;
  const sourceId = source?.hardwareId ?? sourceHardwareId;
  const live = sourceSerial
    ? {
        serial: sourceSerial,
        port: source?.port,
        hardwareId: sourceId,
        customName: deviceAlias(names, sourceId, true, source?.customName),
      }
    : undefined;
  if (live && (savedId === undefined || (savedId && savedId === sourceId))) {
    return { state: 'connected', receiver: live };
  }
  if (!savedId) {
    return { state: savedId === '' ? 'unpaired' : 'unknown', otherSource: live };
  }
  const saved = receivers.find((r) => r.hardwareId === savedId);
  return {
    state: 'saved',
    receiver: {
      hardwareId: savedId,
      port: saved?.port,
      customName: deviceAlias(names, savedId, true, saved?.customName),
    },
    otherSource: sourceId && sourceId !== savedId ? live : undefined,
  };
}

export function deviceAlias(
  names: DeviceNames,
  hardwareId: string | undefined,
  receiver: boolean,
  fallback?: string
) {
  if (!hardwareId) return fallback;
  const key = deviceNameKey(hardwareId, receiver);
  // A confirmed clear must override an older name in the last HID update.
  return names.has(key) ? names.get(key) : fallback;
}

// A body assignment can change during setup. Keep the device name stable.
export function trackerNames(
  names: DeviceNames,
  hardwareId: string | undefined,
  info?: {
    displayName?: string | Uint8Array | null;
    customName?: string | Uint8Array | null;
  } | null,
  fallback?: string
) {
  return {
    customName: deviceAlias(names, hardwareId, false, asText(info?.customName)),
    defaultTrackerName:
      asText(info?.displayName) ??
      (hardwareId ? `Tracker ${hardwareId.slice(-5)}` : fallback),
  };
}

export interface TrackerReceiverStatus {
  groupKey: string;
  groupOrder: number;
  receiverCustomName?: string;
  receiverHardwareId?: string;
  label?: string;
  receiverName?: string;
  connected: boolean;
}

export function compareReceiverGroups(
  a?: TrackerReceiverStatus,
  b?: TrackerReceiverStatus
) {
  return (
    (a?.groupOrder ?? 0) - (b?.groupOrder ?? 0) ||
    compareCustomNames(a?.receiverCustomName, b?.receiverCustomName) ||
    compareIds(a?.receiverHardwareId, b?.receiverHardwareId) ||
    cardNames.compare(a?.receiverName ?? '', b?.receiverName ?? '')
  );
}

export type DeviceCardRow = {
  key: string;
  receiver?: TrackerReceiverStatus;
  devices: DeviceCard[];
};

// Build the display order once. Both the cards and live table consume these rows.
export function deviceCardRows(
  devices: readonly DeviceCard[],
  receiverStatuses: ReadonlyMap<string, TrackerReceiverStatus>
) {
  const rows = new Map<string, DeviceCardRow>();
  for (const device of devices) {
    const receiver = receiverStatuses.get(device.key);
    const key = receiver?.groupKey ?? 'all';
    const row = rows.get(key);
    if (row) row.devices.push(device);
    else rows.set(key, { key, receiver, devices: [device] });
  }
  for (const row of rows.values()) row.devices.sort(compareDeviceCards);
  return [...rows.values()].sort((a, b) =>
    compareReceiverGroups(a.receiver, b.receiver)
  );
}
