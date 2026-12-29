// eslint-disable-next-line @dword-design/import-alias/prefer-alias -- Offline tests run without Vite's @ alias.
import {
  type SmolPairResponseT,
  SmolPairStage,
  SmolPairStatus,
} from '../generated/diagnostics_generated.js';

const failureCauses: Partial<Record<SmolPairStatus, string>> = {
  [SmolPairStatus.INVALID_SELECTION]: 'device',
  [SmolPairStatus.DEVICE_CHANGED]: 'device',
  [SmolPairStatus.PORT_BUSY]: 'busy',
  [SmolPairStatus.TRACKER_NO_REPLY]: 'tracker-silent',
  [SmolPairStatus.RECEIVER_NO_REPLY]: 'receiver-silent',
  [SmolPairStatus.UNSUPPORTED]: 'firmware',
  [SmolPairStatus.RECEIVER_FULL]: 'full',
  [SmolPairStatus.RECEIVER_REJECTED]: 'code',
  [SmolPairStatus.TRACKER_UNCONFIRMED]: 'write',
  [SmolPairStatus.CHANNEL_UNSUPPORTED]: 'channel-unsupported',
  [SmolPairStatus.CHANNEL_MISMATCH]: 'channel-mismatch',
  [SmolPairStatus.SUCCESS]: 'legacy',
};

// An absent IMU field or a silent peer is not evidence of a broken board.
function wirelessCause(reply: SmolPairResponseT, imu?: string) {
  if (reply.slotConflict) return 'slot';
  if (reply.otherReceiverPose) return 'other';
  if (
    reply.trackerChannel >= 0 &&
    reply.receiverChannel >= 0 &&
    reply.trackerChannel !== reply.receiverChannel
  )
    return 'frequency-diff';
  const model = imu?.split('|')[0].trim().toLowerCase();
  if (model === 'none') return 'imu';
  if (model === 'not searching') return 'imu-off';
  if (reply.trackerReports < 0) return 'unmeasured';
  if (!reply.receiverSeen) return 'usb';
  if (reply.trackerReports > 0) return 'no-pose';
  if (reply.trackerChannel < 0 || reply.receiverChannel < 0) return 'unknown-channel';
  if (reply.peersWithPose > 0) return 'single';
  if (reply.pairedPeers > 0) return 'group';
  return 'link';
}

export function pairingCause(reply: SmolPairResponseT, imu?: string) {
  if (reply.status === SmolPairStatus.CONNECTED) return 'connected';
  return reply.status === SmolPairStatus.NO_WIRELESS_DATA
    ? wirelessCause(reply, imu)
    : (failureCauses[reply.status] ?? 'interrupted');
}

// Only a positive serial readback and an explicit IMU: None qualify.
export function pairingView(
  reply: SmolPairResponseT | null,
  imu: string | undefined,
  timedOut: boolean,
  stepProgress: number
) {
  const status = reply?.status;
  const working = status === SmolPairStatus.IN_PROGRESS && !timedOut;
  const succeeded = status === SmolPairStatus.CONNECTED && !timedOut;
  const savedOnly =
    !timedOut &&
    (status === SmolPairStatus.SUCCESS || status === SmolPairStatus.NO_WIRELESS_DATA);
  const waiting = working && reply?.stage === SmolPairStage.WAITING_FOR_POSE;
  const missingImu =
    (waiting || savedOnly) && !!reply && wirelessCause(reply, imu) === 'imu';
  const savedWithoutImu = savedOnly && missingImu;
  const title = working
    ? 'diagnostics_pair-progress'
    : succeeded
      ? 'diagnostics_pair-complete-title'
      : savedWithoutImu
        ? 'diagnostics_pair-no-imu-title'
        : savedOnly
          ? 'diagnostics_pair-saved-title'
          : 'diagnostics_pair-incomplete-title';
  return {
    working,
    waiting,
    succeeded,
    savedOnly,
    missingImu,
    savedWithoutImu,
    title,
    progress: succeeded || savedWithoutImu ? 100 : stepProgress,
  };
}
