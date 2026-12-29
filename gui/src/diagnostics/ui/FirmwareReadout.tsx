import { useLocalization } from '@fluent/react';
import type { ReactNode } from 'react';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';

import {
  formatChannel,
  magnetometerInfo,
  radioChannel,
  type FirmwareInfo,
} from '@/diagnostics/firmware-info';

type FirmwareField = readonly [label: string, value: ReactNode];

const magnetometerModelLabels = new Map([
  ['none', 'diagnostics_usb-sensor-not-detected'],
  ['not searching', 'diagnostics_usb-mag-not-searched'],
  ['unavailable in this firmware', 'diagnostics_usb-mag-unavailable'],
]);

export type MagnetometerStatus =
  | 'enabling'
  | 'disabling'
  | 'verified'
  | 'unsupported'
  | 'busy'
  | 'unconfirmed';

function FirmwareSection({
  title,
  fields,
  children,
  collapsible,
}: {
  title: string;
  fields: readonly FirmwareField[];
  children?: ReactNode;
  collapsible?: boolean;
}) {
  const { l10n } = useLocalization();
  const populated = fields.filter(([, value]) => Boolean(value));
  if (!populated.length && !children) return null;

  const content = (
    <div className="mt-1.5">
      {populated.length > 0 && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(7rem,20%)),1fr))] gap-x-4 gap-y-2">
          {populated.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-background-30">
                {l10n.getString(label)}
              </dt>
              <dd className="text-sm font-medium [overflow-wrap:anywhere]">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </div>
  );
  const className = 'min-w-0 rounded-lg bg-background-70 px-3 py-2.5';
  return collapsible ? (
    <details className={className}>
      <summary className="cursor-pointer text-standard-bold">
        {l10n.getString(title)}
      </summary>
      {content}
    </details>
  ) : (
    <section className={className}>
      <h3 className="text-standard-bold">{l10n.getString(title)}</h3>
      {content}
    </section>
  );
}

export function FirmwareReadout({
  fields = {},
  isReceiver,
  hardwareId,
  rfTest,
  onSetMagnetometer,
  magnetometerStatus,
  disabled,
  usbSerialNumber,
  usbId,
}: {
  fields?: FirmwareInfo;
  isReceiver: boolean;
  hardwareId?: string;
  rfTest?: boolean;
  onSetMagnetometer?: (enabled: boolean) => void;
  magnetometerStatus?: MagnetometerStatus;
  disabled?: boolean;
  usbSerialNumber?: string;
  usbId?: string;
}) {
  const { l10n } = useLocalization();
  const imu = rfTest || isReceiver ? undefined : fields.imu;
  const imuMissing = imu?.split('|')[0].trim().toLowerCase() === 'none';
  const mag =
    rfTest || isReceiver ? undefined : magnetometerInfo(fields.magnetometer);
  const magnetometerLabel = magnetometerModelLabels.get(
    mag?.model?.toLowerCase() ?? ''
  );
  const changing =
    magnetometerStatus === 'enabling' || magnetometerStatus === 'disabling';
  const canSwitch =
    mag?.switchable &&
    onSetMagnetometer &&
    magnetometerStatus !== 'unsupported';
  const channel = radioChannel(fields);
  const radioState =
    rfTest && fields.rfInit
      ? l10n.getString('diagnostics_rf-init-' + fields.rfInit, {
          detail: fields.rfDetail ?? '--',
        })
      : undefined;
  const counters = rfTest ? fields.rfCounters : undefined;
  const extraAddress =
    fields.deviceAddress?.trim().toUpperCase() === hardwareId?.toUpperCase()
      ? undefined
      : fields.deviceAddress;
  const rfChannel = fields.rfChannel?.match(/^(\d+) \((default|custom)\)$/i);

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <FirmwareSection
        title="diagnostics_usb-fw-hardware"
        collapsible
        fields={[
          ['diagnostics_usb-firmware', fields.firmware],
          ['diagnostics_usb-target', fields.target],
          ['diagnostics_usb-board', fields.board],
          ['diagnostics_usb-usb-serial-number', usbSerialNumber],
          ['diagnostics_usb-usb-id', usbId],
          ['diagnostics_usb-soc', fields.soc],
          [
            'diagnostics_usb-fw-bootloader',
            fields.bootloader?.toLowerCase() === 'none'
              ? l10n.getString('diagnostics_usb-fw-bootloader-none')
              : fields.bootloader,
          ],
          ['diagnostics_usb-fw-commit', fields.commit],
          ['diagnostics_usb-fw-branch', fields.branch],
          ['diagnostics_usb-fw-build', fields.buildTime],
          ['diagnostics_usb-uptime', fields.uptime],
          ['diagnostics_rf-init-state', radioState],
        ]}
      />
      {counters && (
        <FirmwareSection
          title="diagnostics_rf-last-counters"
          collapsible
          fields={[
            ['diagnostics_rf-invalid-packets', String(counters.invalid)],
            ['diagnostics_rf-bad-acks', String(counters.rejectedAck)],
            ['diagnostics_rf-crc-errors', String(counters.crc)],
            ['diagnostics_rf-queue-overflow', String(counters.overflow)],
            ['diagnostics_rf-fifo-full', String(counters.fifoFull)],
          ]}
        />
      )}
      <FirmwareSection
        title="diagnostics_usb-fw-sensors"
        fields={[
          [
            'diagnostics_usb-imu',
            imuMissing
              ? l10n.getString('diagnostics_usb-sensor-not-detected')
              : imu,
          ],
          [
            'diagnostics_usb-magnetometer',
            magnetometerLabel ? l10n.getString(magnetometerLabel) : mag?.model,
          ],
          [
            'diagnostics_usb-hid-magnetometer',
            mag?.enabled !== undefined && (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={mag.enabled ? 'text-status-success' : undefined}
                >
                  {l10n.getString(
                    mag.enabled
                      ? 'diagnostics_usb-mag-enabled'
                      : 'diagnostics_usb-mag-disabled'
                  )}
                </span>
                {canSwitch && (
                  <Button
                    type="button"
                    variant={mag.enabled ? 'secondary' : 'primary'}
                    className="!px-2.5 !py-1 !text-xs"
                    disabled={
                      disabled ||
                      changing ||
                      magnetometerStatus === 'unconfirmed'
                    }
                    aria-busy={changing}
                    onClick={() => onSetMagnetometer(!mag.enabled)}
                    id={
                      mag.enabled
                        ? 'diagnostics_usb-mag-disable'
                        : 'diagnostics_usb-mag-enable'
                    }
                  />
                )}
              </div>
            ),
          ],
          ['diagnostics_usb-fw-battery', fields.battery],
        ]}
      >
        {(magnetometerStatus || imuMissing) && (
          <>
            {magnetometerStatus && (
              <div role="status" className="mt-1.5">
                <Typography
                  color={
                    changing
                      ? 'secondary'
                      : magnetometerStatus === 'verified'
                        ? 'text-status-success'
                        : 'text-status-warning'
                  }
                  id={'diagnostics_usb-mag-' + magnetometerStatus}
                />
              </div>
            )}
            {imuMissing && (
              <div className="mt-1.5">
                <Typography color="secondary" id="diagnostics_usb-imu-none" />
              </div>
            )}
          </>
        )}
      </FirmwareSection>
      <FirmwareSection
        title="diagnostics_usb-fw-radio"
        collapsible={!extraAddress}
        fields={[
          [
            'diagnostics_usb-rf-channel',
            channel === undefined
              ? fields.rfChannel
              : rfChannel
                ? l10n.getString(
                    rfChannel[2].toLowerCase() === 'default'
                      ? 'diagnostics_usb-rf-default'
                      : 'diagnostics_usb-rf-custom',
                    { channel: formatChannel(channel) }
                  )
                : formatChannel(channel),
          ],
          [
            'diagnostics_usb-fw-channel-frequency',
            channel === undefined ? fields.channelFrequency : undefined,
          ],
          [
            isReceiver
              ? 'diagnostics_usb-fw-receiver-radio-address'
              : 'diagnostics_usb-device-address',
            extraAddress,
          ],
          ['diagnostics_usb-tracker-id', rfTest ? undefined : fields.trackerId],
          [
            'diagnostics_usb-receiver-address',
            rfTest
              ? undefined
              : fields.receiverAddress?.toLowerCase() === 'none'
                ? l10n.getString('diagnostics_usb-no-saved-pairing')
                : fields.receiverAddress,
          ],
        ]}
      />
      {fields.rawOutput && (
        <details className="rounded-lg bg-background-70 px-3 py-2">
          <summary className="cursor-pointer text-sm text-background-20">
            {l10n.getString('diagnostics_usb-fw-raw')}
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-sm text-background-20">
            {fields.rawOutput}
          </pre>
        </details>
      )}
    </div>
  );
}
