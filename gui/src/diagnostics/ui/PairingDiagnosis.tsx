import { useLocalization } from '@fluent/react';
import {
  type SmolPairResponseT,
  SmolPairStatus,
} from '@/diagnostics/generated/diagnostics_generated';
import { Typography } from '@/components/commons/Typography';
import { pairingCause } from './pairing-result';

export function PairingDiagnosis({
  reply,
  timedOut,
  fallback,
  imu,
}: {
  reply: SmolPairResponseT;
  timedOut: boolean;
  fallback: string;
  imu?: string;
}) {
  const { l10n } = useLocalization();
  const imuKey = imu?.toLowerCase();
  const wireless =
    !timedOut && reply.status === SmolPairStatus.NO_WIRELESS_DATA;
  const measured = wireless && reply.trackerReports >= 0;
  const cause = timedOut ? 'timeout' : pairingCause(reply, imu);
  const warning = wireless || reply.status === SmolPairStatus.SUCCESS;
  const imuValue =
    imuKey === 'none'
      ? l10n.getString('diagnostics_pair-imu-none')
      : imuKey === 'not searching'
        ? l10n.getString('diagnostics_pair-imu-off')
        : imu || l10n.getString('diagnostics_pair-unknown');
  const rows: [string, string][] = [];
  if (wireless || imu) rows.push(['diagnostics_pair-imu', imuValue]);
  if (measured) {
    rows.push([
      'diagnostics_pair-reports',
      reply.receiverSeen
        ? l10n.getString('diagnostics_pair-report-count', {
            count: reply.trackerReports,
          })
        : l10n.getString('diagnostics_pair-no-hid'),
    ]);
    if (
      reply.receiverSeen &&
      reply.peersWithPose >= 0 &&
      reply.pairedPeers >= 0
    ) {
      rows.push([
        'diagnostics_pair-peers',
        l10n.getString('diagnostics_pair-peer-count', {
          seen: reply.peersWithPose,
          saved: reply.pairedPeers,
        }),
      ]);
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-background-50 pt-2">
      <Typography bold id="diagnostics_pair-diagnosis" />
      <Typography
        bold
        color={warning ? 'text-status-warning' : 'text-status-critical'}
        id={`diagnostics_pair-cause-${cause}`}
      />
      {rows.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-standard">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-background-20">{l10n.getString(label)}</dt>
              <dd className="text-right [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <Typography
        id={wireless ? `diagnostics_pair-advice-${cause}` : fallback}
      />
    </div>
  );
}
