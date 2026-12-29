import { useLocalization } from '@fluent/react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Typography } from '@/components/commons/Typography';
import { BatteryIcon } from '@/components/commons/icon/BatteryIcon';
import { WifiIcon } from '@/components/commons/icon/WifiIcon';
import { SerialDeviceType } from '@/diagnostics/generated/diagnostics_generated';
import { TrackerMotionGlow } from '@/diagnostics/host/TrackerMotionGlow';
import { trackerMotionSource } from '@/diagnostics/host/tracker-connection';
import {
  deviceGroups,
  type DeviceCard,
  type DeviceCardRow,
  isSmolReceiverCard,
  type TrackerReceiverStatus,
} from './device-cards';

function DeviceCardList({
  group,
  devices,
  selectedKey,
  onSelect,
  onRename,
  receiverStatuses,
  details,
}: {
  group: (typeof deviceGroups)[number];
  devices: DeviceCard[];
  selectedKey?: string;
  onSelect: (device: DeviceCard) => void;
  onRename?: (device: DeviceCard) => void;
  receiverStatuses: ReadonlyMap<string, TrackerReceiverStatus>;
  details: ReactNode;
}) {
  const { l10n } = useLocalization();
  const listRef = useRef<HTMLUListElement>(null);
  const [rowEndKey, setRowEndKey] = useState<string>();
  const deviceOrder = devices.map((device) => device.key).join('\n');

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !selectedKey) return;

    const cards = Array.from(
      list.querySelectorAll<HTMLElement>(':scope > [data-device-card]')
    );
    const positionDetails = () => {
      const available = list.getBoundingClientRect().width;
      const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
      let rowWidth = 0;
      let selectedRow = false;
      let rowEnd: string | undefined;

      // The details panel takes a separate line, so only card widths count here.
      for (const card of cards) {
        const width = card.getBoundingClientRect().width;
        const nextWidth = rowWidth ? rowWidth + gap + width : width;
        if (rowWidth && nextWidth > available + 0.01) {
          if (selectedRow) break;
          rowWidth = width;
        } else {
          rowWidth = nextWidth;
        }

        const key = card.dataset.deviceCard;
        selectedRow ||= key === selectedKey;
        rowEnd = key;
      }
      setRowEndKey(selectedRow ? rowEnd : undefined);
    };

    positionDetails();
    const observer = new ResizeObserver(positionDetails);
    observer.observe(list);
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [deviceOrder, selectedKey]);

  const items = devices.map((device) => {
    const active = selectedKey === device.key;
    const receiver = receiverStatuses.get(device.key);
    const title = device.title || l10n.getString(group.label);
    const isTracker = device.type === SerialDeviceType.HID_TRACKER;
    const motion = isTracker && trackerMotionSource(device.readout);
    const isReceiver = isSmolReceiverCard(device);
    const deviceName = device.customName ?? device.defaultTrackerName;
    const { battery, charging, rssi } = device.wireless ?? {};
    const reading = device.firmwareStatus === 'diagnostics_usb-auto-reading';
    const busy = device.firmwareStatus === 'diagnostics_usb-auto-busy';
    const showPortStatus = reading || busy;
    const receiverSummary =
      device.type === SerialDeviceType.HID_RECEIVER
        ? l10n.getString('diagnostics_usb-receiver-counts', {
            paired: device.pairings?.rows.length ?? '—',
            online: device.pairings?.onlineCount ?? '—',
          })
        : undefined;
    const color = device.wireless
      ? 'bg-slate-700 text-white hover:bg-slate-600'
      : group.card;
    const badge = device.wireless ? 'bg-slate-200 text-slate-800' : group.badge;
    const canRename = !!onRename && !!device.hardwareId;
    const renameLabel = l10n.getString(
      !canRename
        ? 'diagnostics_usb-rename-waiting'
        : isReceiver
          ? 'diagnostics_usb-rename-receiver'
          : 'diagnostics_usb-rename-tracker'
    );
    return (
      <li
        key={device.key}
        data-device-card={device.key}
        className="relative min-w-0 max-w-full shrink-0"
      >
        {motion && (
          <TrackerMotionGlow
            key={`${device.attachmentKey}:${motion.key}`}
            tracker={motion.tracker}
          />
        )}
        <div
          className={`relative max-w-full rounded-lg transition-colors ${isTracker || isReceiver ? 'w-60' : 'w-fit'} ${color} ${active ? 'ring-[3px] ring-[#ff8c1a] ring-offset-2 ring-offset-background-70' : ''}`}
        >
          <button
            type="button"
            aria-expanded={active}
            aria-controls={active ? 'diagnostics-device-details' : undefined}
            aria-label={
              l10n.getString('diagnostics_usb-card-open-details', {
                name:
                  deviceName && !device.wireless
                    ? `${title} · ${deviceName}`
                    : (deviceName ?? title),
              }) + (receiverSummary ? `, ${receiverSummary}` : '')
            }
            title={deviceName}
            onClick={() => onSelect(device)}
            className="absolute inset-0 w-full rounded-lg focus-visible:ring-2 focus-visible:ring-background-10"
          />
          <div className="pointer-events-none relative flex min-w-40 max-w-full flex-col gap-1 px-3 py-2 text-left">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {!device.wireless && (
                <span className="min-w-0 break-words text-standard-bold">
                  {title}
                </span>
              )}
              <span
                className={`rounded px-1.5 py-0.5 text-xs leading-none ${badge}`}
              >
                {l10n.getString(
                  device.wireless
                    ? 'diagnostics_usb-wireless'
                    : 'diagnostics_usb-wired'
                )}
              </span>
              <span
                aria-hidden="true"
                className={active ? undefined : 'invisible'}
              >
                ▾
              </span>
              {device.wireless && (
                <span className="ml-auto flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
                  {battery !== undefined && (
                    <span
                      className="inline-flex items-center gap-1"
                      aria-label={
                        l10n.getString('tracker-table-column-battery') +
                        ' ' +
                        battery +
                        '%'
                      }
                    >
                      <BatteryIcon
                        value={battery / 100}
                        charging={!!charging}
                      />
                      {battery}%
                    </span>
                  )}
                  {rssi !== undefined && (
                    <span
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                      aria-label={
                        l10n.getString('diagnostics_usb-receiver-signal') +
                        ' ' +
                        rssi +
                        ' dBm'
                      }
                    >
                      <WifiIcon value={rssi} size={14} />
                      {rssi} dBm
                    </span>
                  )}
                </span>
              )}
              {showPortStatus && (
                <span
                  role="status"
                  className="ml-auto inline-flex items-center gap-1 text-xs font-semibold"
                >
                  {reading && (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-3 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
                      />
                      <span className="sr-only">
                        {l10n.getString('diagnostics_usb-auto-reading')}
                      </span>
                    </>
                  )}
                  {busy && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-950">
                      {l10n.getString('diagnostics_usb-port-in-use')}
                    </span>
                  )}
                </span>
              )}
            </span>
            {device.description && (
              <span className="max-w-full break-words text-standard opacity-85">
                {device.description}
              </span>
            )}
            {isReceiver && deviceName && (
              <span className="text-sm font-semibold [overflow-wrap:anywhere]">
                {deviceName}
              </span>
            )}
            <span className="flex min-w-0 max-w-full items-center gap-1.5 text-sm">
              {!isTracker && (!showPortStatus || device.hardwareId) && (
                <span className="shrink-0 font-medium">
                  {l10n.getString('tracker-infos-hardware_identifier')}
                </span>
              )}
              {isTracker ? (
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {deviceName ?? '—'}
                </span>
              ) : device.hardwareId ? (
                <span className="min-w-0 font-mono font-semibold tracking-wide [overflow-wrap:anywhere]">
                  {device.hardwareId}
                </span>
              ) : showPortStatus ? null : (
                <span className="min-w-0 opacity-80">
                  {device.type === SerialDeviceType.ESP_TRACKER
                    ? '--'
                    : l10n.getString(
                        device.firmwareStatus ??
                          'diagnostics_usb-card-hardware-id-pending'
                      )}
                </span>
              )}
              {(isTracker || isReceiver) && !device.fixedName && (
                <button
                  type="button"
                  aria-label={renameLabel}
                  title={renameLabel}
                  disabled={!canRename}
                  onClick={() => onRename?.(device)}
                  className="pointer-events-auto ml-auto grid h-6 w-6 shrink-0 place-items-center rounded text-background-10 hover:bg-background-90/20 focus-visible:ring-2 focus-visible:ring-background-10 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m10.8 3.2 2 2M2.5 13.5l3.2-.8 7.1-7.1a1.42 1.42 0 0 0-2-2L3.7 10.7l-1.2 2.8Z" />
                  </svg>
                </button>
              )}
            </span>
            {receiverSummary && (
              <span className="text-sm font-medium tabular-nums">
                {receiverSummary}
              </span>
            )}
            {receiver?.label && (
              <span
                className={`max-w-full break-words text-sm font-medium ${receiver.connected ? 'text-status-success' : receiver.groupKey === 'unpaired' ? 'text-amber-200' : ''}`}
              >
                {receiver.label}
              </span>
            )}
          </div>
        </div>
      </li>
    );
  });
  const rowEnd = devices.findIndex((device) => device.key === rowEndKey);
  if (selectedKey && rowEnd >= 0) {
    items.splice(
      rowEnd + 1,
      0,
      <li
        key="device-details"
        role="presentation"
        className="w-full min-w-0 shrink-0"
      >
        {details}
      </li>
    );
  }

  return (
    <ul ref={listRef} className="flex w-full flex-wrap items-start gap-2">
      {items}
    </ul>
  );
}

export function DeviceCardGroup({
  group,
  rows,
  count,
  selectedKey,
  onSelect,
  onRename,
  receiverStatuses,
  details,
}: Omit<Parameters<typeof DeviceCardList>[0], 'devices'> & {
  rows: DeviceCardRow[];
  count: number;
}) {
  const { l10n } = useLocalization();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`size-1.5 rounded-full ${group.dot}`}
        />
        <Typography color="secondary">
          {l10n.getString(group.label)} · {count}
        </Typography>
      </div>
      {rows.map((row) => (
        <DeviceCardList
          key={row.key}
          group={group}
          devices={row.devices}
          selectedKey={
            row.devices.some((device) => device.key === selectedKey)
              ? selectedKey
              : undefined
          }
          onSelect={onSelect}
          onRename={onRename}
          receiverStatuses={receiverStatuses}
          details={details}
        />
      ))}
    </div>
  );
}
