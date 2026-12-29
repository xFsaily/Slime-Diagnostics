import { useLocalization } from '@fluent/react';

export type DeviceInfoRow = readonly [label: string, value: string | undefined];

export const hiddenWindowsProperties = new Set([
  'instance-id',
  'parent-id',
  'hardware-ids',
  'compatible-ids',
  'windows-manufacturer',
  'location-info',
  'location-paths',
  'device-description',
  'device-class',
  'class-id',
  'bus-type',
  'bus-address',
  'capabilities',
  'device-status-flags',
  'sibling-interfaces',
  'container-id',
  'driver-provider',
  'driver-version',
  'driver-description',
  'driver-inf',
  'driver-date',
  'installed-at',
  'first-installed-at',
]);

export function DeviceInfoRows({
  rows,
  className = '',
  labelClassName = 'text-background-30',
}: {
  rows: readonly DeviceInfoRow[];
  className?: string;
  labelClassName?: string;
}) {
  const { l10n } = useLocalization();
  return (
    <dl
      className={`grid grid-cols-1 gap-x-3 gap-y-1 text-standard sm:grid-cols-[minmax(0,12rem),minmax(0,1fr)] ${className}`}
    >
      {rows.map(
        ([label, value]) =>
          value && (
            <div key={label} className="contents">
              <dt className={labelClassName}>{l10n.getString(label)}</dt>
              <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {value}
              </dd>
            </div>
          )
      )}
    </dl>
  );
}
