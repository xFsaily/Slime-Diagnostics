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
  ['none', 'beginner_usb-sensor-not-detected'],
  ['not searching', 'beginner_usb-mag-not-searched'],
  ['unavailable in this firmware', 'beginner_usb-mag-unavailable'],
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
      ? l10n.getString('beginner_rf-init-' + fields.rfInit, {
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
        title="beginner_usb-fw-hardware"
        collapsible
        fields={[
          ['beginner_usb-firmware', fields.firmware],
          ['beginner_usb-target', fields.target],
          ['beginner_usb-board', fields.board],
          ['beginner_usb-usb-serial-number', usbSerialNumber],
          ['beginner_usb-usb-id', usbId],
          ['beginner_usb-soc', fields.soc],
          [
            'beginner_usb-fw-bootloader',
            fields.bootloader?.toLowerCase() === 'none'
              ? l10n.getString('beginner_usb-fw-bootloader-none')
              : fields.bootloader,
          ],
          ['beginner_usb-fw-commit', fields.commit],
          ['beginner_usb-fw-branch', fields.branch],
          ['beginner_usb-fw-build', fields.buildTime],
          ['beginner_usb-uptime', fields.uptime],
          ['beginner_rf-init-state', radioState],
        ]}
      />
      {counters && (
        <FirmwareSection
          title="beginner_rf-last-counters"
          collapsible
          fields={[
            ['beginner_rf-invalid-packets', String(counters.invalid)],
            ['beginner_rf-bad-acks', String(counters.rejectedAck)],
            ['beginner_rf-crc-errors', String(counters.crc)],
            ['beginner_rf-queue-overflow', String(counters.overflow)],
            ['beginner_rf-fifo-full', String(counters.fifoFull)],
          ]}
        />
      )}
      <FirmwareSection
        title="beginner_usb-fw-sensors"
        fields={[
          [
            'beginner_usb-imu',
            imuMissing
              ? l10n.getString('beginner_usb-sensor-not-detected')
              : imu,
          ],
          [
            'beginner_usb-magnetometer',
            magnetometerLabel ? l10n.getString(magnetometerLabel) : mag?.model,
          ],
          [
            'beginner_usb-hid-magnetometer',
            mag?.enabled !== undefined && (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={mag.enabled ? 'text-status-success' : undefined}
                >
                  {l10n.getString(
                    mag.enabled
                      ? 'beginner_usb-mag-enabled'
                      : 'beginner_usb-mag-disabled'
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
                        ? 'beginner_usb-mag-disable'
                        : 'beginner_usb-mag-enable'
                    }
                  />
                )}
              </div>
            ),
          ],
          ['beginner_usb-fw-battery', fields.battery],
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
                  id={'beginner_usb-mag-' + magnetometerStatus}
                />
              </div>
            )}
            {imuMissing && (
              <div className="mt-1.5">
                <Typography color="secondary" id="beginner_usb-imu-none" />
              </div>
            )}
          </>
        )}
      </FirmwareSection>
      <FirmwareSection
        title="beginner_usb-fw-radio"
        collapsible={!extraAddress}
        fields={[
          [
            'beginner_usb-rf-channel',
            channel === undefined
              ? fields.rfChannel
              : rfChannel
                ? l10n.getString(
                    rfChannel[2].toLowerCase() === 'default'
                      ? 'beginner_usb-rf-default'
                      : 'beginner_usb-rf-custom',
                    { channel: formatChannel(channel) }
                  )
                : formatChannel(channel),
          ],
          [
            'beginner_usb-fw-channel-frequency',
            channel === undefined ? fields.channelFrequency : undefined,
          ],
          [
            isReceiver
              ? 'beginner_usb-fw-receiver-radio-address'
              : 'beginner_usb-device-address',
            extraAddress,
          ],
          ['beginner_usb-tracker-id', rfTest ? undefined : fields.trackerId],
          [
            'beginner_usb-receiver-address',
            rfTest
              ? undefined
              : fields.receiverAddress?.toLowerCase() === 'none'
                ? l10n.getString('beginner_usb-no-saved-pairing')
                : fields.receiverAddress,
          ],
        ]}
      />
      {fields.rawOutput && (
        <details className="rounded-lg bg-background-70 px-3 py-2">
          <summary className="cursor-pointer text-sm text-background-20">
            {l10n.getString('beginner_usb-fw-raw')}
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-sm text-background-20">
            {fields.rawOutput}
          </pre>
        </details>
      )}
    </div>
  );
}
