import { Typography } from '@/components/commons/Typography';
import { attachHidSources, radioAddress } from './tracker-connection';
import {
  BoardType,
  FirmwareErrorCode,
  ImuType,
  MagnetometerStatus,
  McuType,
  TrackerStatus,
} from 'solarxr-protocol';
import { DeviceInfoRows } from '@/diagnostics/ui/DeviceInfoRows';
import {
  asText,
  type DeviceNames,
  deviceAlias,
} from '@/diagnostics/ui/device-cards';

function measurement(value: number | bigint | null | undefined, unit = '') {
  return value == null ? undefined : `${value}${unit}`;
}

function vector(value: { x: number; y: number; z: number; w?: number } | null) {
  if (!value) return undefined;
  const { x, y, z, w } = value;
  return w === undefined
    ? `X ${x}, Y ${y}, Z ${z}`
    : `X ${x}, Y ${y}, Z ${z}, W ${w}`;
}

export function HidDeviceReadout({
  devices,
  serial,
  names,
}: {
  devices: ReturnType<typeof attachHidSources>;
  serial?: string;
  names: DeviceNames;
}) {
  const matches = serial
    ? devices.filter(
        (d) =>
          asText(d.hidSource?.hidSourceSerial)?.toUpperCase() ===
          serial.toUpperCase()
      )
    : [];

  return (
    <div className="flex flex-col gap-3 border-t border-background-60 pt-3">
      <Typography bold id="diagnostics_usb-hid-readout" />
      {!serial && (
        <Typography color="secondary" id="diagnostics_usb-hid-unmatched" />
      )}
      {serial && !matches.length && (
        <Typography color="secondary" id="diagnostics_usb-hid-no-data" />
      )}
      {matches.map(
        ({
          id,
          customName,
          hardwareInfo: info,
          hidSource,
          hardwareStatus: status,
          trackers,
        }) => (
          <div
            key={id?.id ?? hidSource?.hidTrackerId}
            className="flex flex-col gap-2 rounded-md bg-background-70 p-3"
          >
            <Typography bold>
              {deviceAlias(
                names,
                radioAddress(info?.hardwareIdentifier),
                false,
                asText(customName)
              ) ?? asText(info?.hardwareIdentifier)}
            </Typography>
            <DeviceInfoRows
              rows={[
                [
                  'diagnostics_usb-hid-source-serial',
                  asText(hidSource?.hidSourceSerial),
                ],
                [
                  'diagnostics_usb-hid-tracker-id',
                  measurement(hidSource?.hidTrackerId),
                ],
                [
                  'tracker-infos-hardware_identifier',
                  asText(info?.hardwareIdentifier),
                ],
                ['diagnostics_usb-hid-server-id', measurement(id?.id)],
                [
                  'diagnostics_usb-hid-manufacturer',
                  asText(info?.manufacturer),
                ],
                [
                  'diagnostics_usb-board',
                  info ? BoardType[info.officialBoardType] : undefined,
                ],
                [
                  'diagnostics_usb-hid-mcu',
                  info ? McuType[info.mcuId] : undefined,
                ],
                ['diagnostics_usb-firmware', asText(info?.firmwareVersion)],
                [
                  'diagnostics_usb-hid-firmware-date',
                  asText(info?.firmwareDate),
                ],
                [
                  'diagnostics_usb-hid-error',
                  status?.errorStatus == null
                    ? undefined
                    : FirmwareErrorCode[status.errorStatus],
                ],
                [
                  'diagnostics_usb-hid-battery',
                  measurement(status?.batteryPctEstimate, '%'),
                ],
                [
                  'diagnostics_usb-hid-voltage',
                  measurement(status?.batteryVoltage, ' V'),
                ],
                [
                  'diagnostics_usb-hid-runtime',
                  measurement(status?.batteryRuntimeEstimate, ' µs'),
                ],
                ['diagnostics_usb-hid-rssi', measurement(status?.rssi, ' dBm')],
                [
                  'diagnostics_usb-hid-packets-received',
                  measurement(status?.packetsReceived),
                ],
                [
                  'diagnostics_usb-hid-packets-lost',
                  measurement(status?.packetsLost),
                ],
                [
                  'diagnostics_usb-hid-loss',
                  status?.packetLoss == null
                    ? undefined
                    : measurement(status.packetLoss * 100, '%'),
                ],
                ['diagnostics_usb-hid-ping', measurement(status?.ping, ' ms')],
              ]}
            />
            {trackers.map((tracker) => (
              <DeviceInfoRows
                key={tracker.trackerId?.trackerNum}
                rows={[
                  [
                    'diagnostics_usb-hid-tracker-name',
                    (tracker.trackerId?.trackerNum === 0
                      ? deviceAlias(
                          names,
                          radioAddress(info?.hardwareIdentifier),
                          false,
                          asText(tracker.info?.customName)
                        )
                      : asText(tracker.info?.customName)) ??
                      asText(tracker.info?.displayName),
                  ],
                  ['diagnostics_usb-hid-status', TrackerStatus[tracker.status]],
                  [
                    'diagnostics_usb-imu',
                    tracker.info ? ImuType[tracker.info.imuType] : undefined,
                  ],
                  [
                    'diagnostics_usb-hid-magnetometer',
                    tracker.info
                      ? MagnetometerStatus[tracker.info.magnetometer]
                      : undefined,
                  ],
                  [
                    'diagnostics_usb-hid-temperature',
                    measurement(tracker.temp?.temp, ' °C'),
                  ],
                  ['diagnostics_usb-hid-tps', measurement(tracker.tps, ' /s')],
                  ['diagnostics_usb-hid-rotation', vector(tracker.rotation)],
                  ['diagnostics_usb-hid-position', vector(tracker.position)],
                  [
                    'diagnostics_usb-hid-acceleration',
                    vector(tracker.linearAcceleration),
                  ],
                  [
                    'diagnostics_usb-hid-magnetic-vector',
                    vector(tracker.rawMagneticVector),
                  ],
                ]}
              />
            ))}
          </div>
        )
      )}
    </div>
  );
}
