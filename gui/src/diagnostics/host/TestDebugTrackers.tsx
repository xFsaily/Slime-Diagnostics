import { useLocalization } from '@fluent/react';
import { useNavigate } from 'react-router-dom';
import type { TrackerDataT } from 'solarxr-protocol';
import { Typography } from '@/components/commons/Typography';
import { TrackersTable } from '@/components/tracker/TrackersTable';
import type { FlatDeviceTracker } from '@/store/app-store';
import {
  type DeviceCard,
  type DeviceNames,
  trackerNames,
} from '@/diagnostics/ui/device-cards';
import {
  type DiagnosticDevice,
  onlineTrackersInCardOrder,
  radioAddress,
} from './tracker-connection';

export function TestDebugTrackers({
  devices,
  cards,
  savedDeviceNames,
  usbSerials,
  usbHardwareIds,
}: {
  devices: readonly DiagnosticDevice[];
  cards: readonly DeviceCard[];
  savedDeviceNames: DeviceNames;
  usbSerials: ReadonlySet<string>;
  usbHardwareIds: ReadonlySet<string>;
}) {
  const trackers = onlineTrackersInCardOrder(devices, cards);
  const { l10n } = useLocalization();
  const navigate = useNavigate();
  if (!trackers.length) return null;

  function openTrackerSettings({ trackerId }: TrackerDataT) {
    if (trackerId?.deviceId) {
      navigate(`/tracker/${trackerId.trackerNum}/${trackerId.deviceId.id}`);
    }
  }

  function isUsbConnected(device?: DiagnosticDevice) {
    const hardwareIdentifier = device?.hardwareInfo?.hardwareIdentifier;
    const hidSourceSerial = device?.hidSource?.hidSourceSerial;
    return (
      (typeof hidSourceSerial === 'string' &&
        usbSerials.has(hidSourceSerial.toUpperCase())) ||
      (typeof hardwareIdentifier === 'string' &&
        usbHardwareIds.has(hardwareIdentifier.toUpperCase()))
    );
  }

  function getNameDisplay(data: FlatDeviceTracker) {
    const { tracker, device } = data;
    // A device may expose more than one tracker. Only its primary sensor
    // owns the saved hardware alias.
    const hardwareId =
      tracker.trackerId?.trackerNum === 0 && !tracker.info?.isComputed
        ? radioAddress(device?.hardwareInfo?.hardwareIdentifier)
        : undefined;
    const names = trackerNames(savedDeviceNames, hardwareId, tracker.info);
    return {
      name: names.customName ?? names.defaultTrackerName,
      hideUnassignedIcon: true,
      badge: isUsbConnected(device) && (
        <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs font-semibold text-emerald-300">
          {l10n.getString('diagnostics_usb-tracker-usb-connected')}
        </span>
      ),
    };
  }

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <Typography variant="section-title" id="diagnostics_usb-live-trackers" />
      <TrackersTable
        flatTrackers={trackers}
        clickedTracker={openTrackerSettings}
        getNameDisplay={getNameDisplay}
        preserveOrder
      />
    </section>
  );
}
