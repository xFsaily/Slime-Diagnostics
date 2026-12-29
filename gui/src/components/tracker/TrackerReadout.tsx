import { useLocalization } from '@fluent/react';
import type { ReactNode } from 'react';
import {
  BoardType,
  type DeviceDataT,
  ImuType,
  MagnetometerStatus,
  type TrackerDataT,
} from 'solarxr-protocol';
import { Typography } from '@/components/commons/Typography';
import { StayAlignedInfo } from '@/components/stay-aligned/StayAlignedInfo';
import { QuaternionToEulerDegrees } from '@/maths/quaternion';
import { formatVector3 } from '@/utils/formatting';

type Reading = readonly [label: string, value: ReactNode];

function ReadoutRows({ rows }: { rows: Reading[] }) {
  return (
    <>
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <Typography id={label} />
          <div className="min-w-0 text-end">
            {typeof value === 'string' ||
            typeof value === 'number' ||
            value == null ? (
              <Typography textAlign="text-end">
                {String(value ?? '--')}
              </Typography>
            ) : (
              value
            )}
          </div>
        </div>
      ))}
    </>
  );
}

export function TrackerHardwareReadout({
  device,
  tracker,
  availableOnly = false,
  imuFallback,
  heading,
}: {
  device?: DeviceDataT;
  tracker?: TrackerDataT;
  availableOnly?: boolean;
  imuFallback?: string;
  heading?: ReactNode;
}) {
  const { l10n } = useLocalization();
  const hardware = device?.hardwareInfo;
  const stats = device?.hardwareStatus;
  const imu = tracker?.info?.imuType;
  const mag = tracker?.info?.magnetometer;
  const board = hardware?.officialBoardType
    ? l10n.getString('board_type-' + BoardType[hardware.officialBoardType])
    : typeof hardware?.boardType === 'string'
      ? hardware.boardType
      : undefined;

  const rows: Reading[] = [
    ['tracker-infos-imu', (imu ? ImuType[imu] : undefined) ?? imuFallback],
    ['tracker-infos-board_type', board],
    [
      'tracker-infos-magnetometer',
      mag === undefined
        ? undefined
        : l10n.getString('tracker-infos-magnetometer-status-v1', {
            status: MagnetometerStatus[mag],
          }),
    ],
    [
      'tracker-infos-network_version',
      hardware?.networkProtocolVersion || undefined,
    ],
  ];
  if (availableOnly || stats?.packetsReceived !== null) {
    rows.push(
      [
        'tracker-infos-packet_loss',
        stats?.packetLoss == null
          ? undefined
          : (stats.packetLoss * 100).toFixed(0) + '%',
      ],
      [
        'tracker-infos-packets_lost',
        stats?.packetsLost ?? (availableOnly ? undefined : 0),
      ],
      [
        'tracker-infos-packets_received',
        stats?.packetsReceived ?? (availableOnly ? undefined : 0),
      ]
    );
  }
  const visible = availableOnly
    ? rows.filter(([, value]) => value != null && value !== '')
    : rows;
  if (!visible.length) return null;
  return (
    <>
      {heading}
      <ReadoutRows rows={visible} />
    </>
  );
}

export function TrackerRotationReadout({
  tracker,
  availableOnly = false,
}: {
  tracker?: TrackerDataT;
  availableOnly?: boolean;
}) {
  const raw = tracker?.rotation;
  const adjusted = tracker?.rotationIdentityAdjusted ?? raw;
  const rows: Reading[] = [];

  if (tracker?.position) {
    rows.push([
      'widget-imu_visualizer-position',
      formatVector3(tracker.position, 2),
    ]);
  }
  if (raw || !availableOnly) {
    rows.push([
      'widget-imu_visualizer-rotation_raw',
      formatVector3(QuaternionToEulerDegrees(raw), 2),
    ]);
  }
  if (adjusted || !availableOnly) {
    rows.push([
      'widget-imu_visualizer-rotation_preview',
      formatVector3(QuaternionToEulerDegrees(adjusted), 2),
    ]);
  }
  if (tracker?.linearAcceleration) {
    rows.push([
      'widget-imu_visualizer-acceleration',
      formatVector3(tracker.linearAcceleration, 1),
    ]);
  }
  if (tracker?.rawMagneticVector) {
    rows.push([
      'tracker-infos-magnetometer',
      formatVector3(tracker.rawMagneticVector, 1),
    ]);
  }
  if (tracker?.stayAligned) {
    rows.push([
      'widget-imu_visualizer-stay_aligned',
      <StayAlignedInfo color="primary" tracker={tracker} />,
    ]);
  }
  return <ReadoutRows rows={rows} />;
}
