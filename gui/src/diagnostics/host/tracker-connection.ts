import { DeviceDataT, type TrackerDataT, TrackerStatus } from 'solarxr-protocol';
/* eslint-disable @dword-design/import-alias/prefer-alias -- The standalone diagnostics tests compile these imports with tsc and run them in Node without Vite's @ alias. */
import type { HidSourceT } from '../generated/diagnostics_generated';
import { sourceFor, trackerState } from '../tracker-state.js';

export { radioAddress } from '../tracker-state.js';
/* eslint-enable @dword-design/import-alias/prefer-alias */

export type DiagnosticDevice = DeviceDataT & { hidSource?: HidSourceT };

export function hidSourceFor(device: DeviceDataT, sources: readonly HidSourceT[]) {
  return sourceFor(device.id?.id, device.hardwareInfo?.hardwareIdentifier, sources);
}

export function attachHidSources(
  devices: readonly DeviceDataT[],
  sources: readonly HidSourceT[]
): DiagnosticDevice[] {
  return devices.map((device) => {
    const source = hidSourceFor(device, sources);
    // Never write diagnostics fields into the shared SolarXR feed.
    return source
      ? Object.assign(new DeviceDataT(), device, { hidSource: source })
      : device;
  });
}

const offlineStatuses = new Set([
  TrackerStatus.NONE,
  TrackerStatus.DISCONNECTED,
  TrackerStatus.TIMED_OUT,
]);

export function isTrackerOnline(tracker: TrackerDataT) {
  return !offlineStatuses.has(tracker.status);
}

export const { findTrackerReadout, findWirelessTrackers, receiverPairings } =
  trackerState<DiagnosticDevice, TrackerDataT>({
    hardwareId: (device) => device.hardwareInfo?.hardwareIdentifier,
    sourceSerial: (device) => device.hidSource?.hidSourceSerial,
    trackers: (device) => device.trackers,
    computed: (tracker) => !!tracker.info?.isComputed,
    online: isTrackerOnline,
    hasPose: (tracker) =>
      tracker.status === TrackerStatus.OK &&
      !!(tracker.rotationIdentityAdjusted || tracker.rotation),
    primary: (tracker) => tracker.trackerId?.trackerNum === 0,
  });

export type ReceiverPairings = ReturnType<typeof receiverPairings>;
export type TrackerReadout = NonNullable<ReturnType<typeof findTrackerReadout>>;

export function onlineTrackersInCardOrder(
  devices: readonly DiagnosticDevice[],
  cards: readonly { readout?: TrackerReadout }[]
) {
  // Cards reference the same feed snapshot. Keep sensors together and append
  // live devices without a card, without duplicating devices or reviving stale ones.
  const remaining = new Set(devices);
  const ordered: DiagnosticDevice[] = [];
  for (const { readout } of cards) {
    if (readout && remaining.delete(readout.device)) ordered.push(readout.device);
  }
  return [...ordered, ...remaining].flatMap((device) =>
    device.trackers.filter(isTrackerOnline).map((tracker) => ({ device, tracker }))
  );
}

// Reset the motion history if a different physical sensor starts supplying poses.
export function trackerMotionSource(readout?: TrackerReadout) {
  if (!readout?.hasPose || !readout.tracker.rotation) return;
  const { device, tracker } = readout;
  return {
    key: `${device.id?.id}:${tracker.trackerId?.trackerNum}`,
    tracker,
  };
}
