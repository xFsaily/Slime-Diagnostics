import { useLocalization } from '@fluent/react';
import { Typography } from '@/components/commons/Typography';
import type { ReceiverPairings } from '@/diagnostics/host/tracker-connection';
import { wirelessReadings } from './device-cards';

export function ReceiverTrackers({
  pairings,
  pending,
  getCustomName,
}: {
  pairings: ReceiverPairings;
  pending: boolean;
  getCustomName: (
    hardwareId: string,
    liveName?: string | Uint8Array | null
  ) => string | undefined;
}) {
  const { l10n } = useLocalization();
  const title = l10n.getString('diagnostics_usb-receiver-trackers');
  return (
    <section className="min-w-0 rounded-lg bg-background-70 p-3">
      <Typography bold>{title}</Typography>
      {!pairings?.rows.length ? (
        <div className="mt-2 text-sm text-background-20">
          {l10n.getString(
            pairings
              ? 'diagnostics_usb-fw-no-paired-devices'
              : pending
                ? 'diagnostics_usb-receiver-reading'
                : 'diagnostics_usb-receiver-unavailable'
          )}
        </div>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table
            className="w-full text-left text-sm tabular-nums"
            aria-label={title}
          >
            <thead className="whitespace-nowrap text-xs text-background-20">
              <tr>
                <th className="pb-1.5 pr-2 font-medium">
                  {l10n.getString('tracker-settings-name_section')}
                </th>
                <th className="hidden pb-1.5 pr-2 font-medium md:table-cell">
                  {l10n.getString('tracker-infos-hardware_identifier')}
                </th>
                <th className="pb-1.5 font-medium">
                  {l10n.getString('diagnostics_usb-receiver-status')}
                </th>
                <th className="pb-1.5 pl-2 text-right font-medium">
                  {l10n.getString('diagnostics_usb-receiver-signal')}
                </th>
                <th className="pb-1.5 pl-2 text-right font-medium">
                  {l10n.getString('tracker-table-column-battery')}
                </th>
              </tr>
            </thead>
            <tbody>
              {pairings.rows.map(({ hardwareId, live }) => {
                const info = live?.tracker?.info;
                const name =
                  getCustomName(hardwareId, info?.customName) ||
                  (typeof info?.displayName === 'string' &&
                    info.displayName.trim()) ||
                  `Tracker ${hardwareId.slice(-5)}`;
                const { rssi, battery } = wirelessReadings(
                  live?.device.hardwareStatus
                );
                return (
                  <tr
                    key={hardwareId}
                    className="border-t border-background-60"
                  >
                    <th
                      scope="row"
                      className="py-2 pr-2 font-semibold [overflow-wrap:anywhere]"
                    >
                      {name}
                      <span className="block font-mono text-xs font-normal text-background-20 md:hidden">
                        {hardwareId}
                      </span>
                    </th>
                    <td className="hidden pr-2 font-mono text-background-10 md:table-cell">
                      {hardwareId}
                    </td>
                    <td className="whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${live ? 'text-status-success' : 'text-background-20'}`}
                      >
                        <span
                          aria-hidden="true"
                          className="size-1.5 rounded-full bg-current"
                        />
                        {l10n.getString(
                          live
                            ? 'diagnostics_usb-receiver-online'
                            : pairings.onlineCount === undefined
                              ? 'diagnostics_usb-receiver-unknown'
                              : 'diagnostics_usb-receiver-offline'
                        )}
                      </span>
                    </td>
                    <td className="whitespace-nowrap pl-2 text-right">
                      {rssi === undefined ? '—' : `${rssi} dBm`}
                    </td>
                    <td className="whitespace-nowrap pl-2 text-right">
                      {battery === undefined ? '—' : `${battery}%`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
