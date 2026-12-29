import { useLocalization } from '@fluent/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DiagnosticMessage,
  SmolPairRequestT,
  SmolPairResponseT,
  SmolPairStage,
  SmolPairStatus,
} from '@/diagnostics/generated/diagnostics_generated';
import { BaseModal } from '@/components/commons/BaseModal';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { useDiagnostics } from '@/diagnostics/provider';
import {
  formatChannel,
  parseFirmwareReadout,
  type FirmwareInfo,
} from '@/diagnostics/firmware-info';
import { PairingDiagnosis } from './PairingDiagnosis';
import { pairingCause, pairingView } from './pairing-result';
import {
  type CurrentPairing,
  receiverKey,
  selectReceiver,
} from './device-cards';
import { diagnostic, firmwareFields } from './diagnostic-log';

export interface PairDevice {
  port: string;
  serial: string;
  hardwareId?: string;
  customName?: string;
}

function readPairInfo(info: SmolPairResponseT['trackerInfo'] | undefined) {
  return typeof info === 'string' ? parseFirmwareReadout(info) : null;
}

const steps = {
  [SmolPairStage.CHECKING]: {
    progress: 10,
    id: 'diagnostics_pair-checking',
  },
  [SmolPairStage.CHECKING_CHANNEL]: {
    progress: 20,
    id: 'diagnostics_pair-checking-channel',
  },
  [SmolPairStage.REGISTERING]: {
    progress: 35,
    id: 'diagnostics_pair-registering',
  },
  [SmolPairStage.WRITING]: {
    progress: 50,
    id: 'diagnostics_pair-writing',
  },
  [SmolPairStage.SYNCING_CHANNEL]: {
    progress: 65,
    id: 'diagnostics_pair-syncing-channel',
  },
  [SmolPairStage.VERIFYING]: {
    progress: 80,
    id: 'diagnostics_pair-verifying',
  },
  [SmolPairStage.WAITING_FOR_POSE]: {
    progress: 90,
    id: 'diagnostics_pair-waiting',
  },
};

const messages: Partial<Record<SmolPairStatus, string>> = {
  [SmolPairStatus.INVALID_SELECTION]: 'diagnostics_pair-device-changed',
  [SmolPairStatus.DEVICE_CHANGED]: 'diagnostics_pair-device-changed',
  [SmolPairStatus.PORT_BUSY]: 'diagnostics_pair-port-busy',
  [SmolPairStatus.TRACKER_NO_REPLY]: 'diagnostics_pair-no-reply',
  [SmolPairStatus.RECEIVER_NO_REPLY]: 'diagnostics_pair-no-reply',
  [SmolPairStatus.UNSUPPORTED]: 'diagnostics_pair-unsupported',
  [SmolPairStatus.RECEIVER_FULL]: 'diagnostics_pair-receiver-full',
  [SmolPairStatus.RECEIVER_REJECTED]: 'diagnostics_pair-receiver-rejected',
  [SmolPairStatus.TRACKER_UNCONFIRMED]: 'diagnostics_pair-tracker-unconfirmed',
  [SmolPairStatus.NO_WIRELESS_DATA]: 'diagnostics_pair-advice-unmeasured',
  [SmolPairStatus.CHANNEL_UNSUPPORTED]: 'diagnostics_pair-channel-unsupported',
  [SmolPairStatus.CHANNEL_MISMATCH]: 'diagnostics_pair-channel-mismatch',
  [SmolPairStatus.CONNECTED]: 'diagnostics_pair-complete',
  // Older servers only confirm the serial readback.
  [SmolPairStatus.SUCCESS]: 'diagnostics_pair-saved',
};

function WaitingForPose({ missingImu }: { missingImu: boolean }) {
  const [seconds, setSeconds] = useState(10);
  useEffect(() => {
    const deadline = Date.now() + 10000;
    const timer = window.setInterval(() => {
      setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    }, 500);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <Typography
      id={
        missingImu
          ? 'diagnostics_pair-no-imu-waiting'
          : 'diagnostics_pair-waiting'
      }
      vars={{ seconds }}
    />
  );
}

function CurrentReceiver({ state, receiver, otherSource }: CurrentPairing) {
  const { l10n } = useLocalization();
  const describe = (device: NonNullable<CurrentPairing['receiver']>) =>
    [
      device.customName,
      device.port,
      device.hardwareId &&
        l10n.getString('diagnostics_pair-current-id', {
          hardwareId: device.hardwareId,
        }),
    ]
      .filter(Boolean)
      .join(' · ') || device.serial;
  return (
    <div className="mt-1 flex flex-col gap-1 rounded-lg bg-background-70 px-3 py-2 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-semibold">
          {l10n.getString('diagnostics_pair-current')}
        </span>
        {receiver ? (
          <>
            <span>{describe(receiver)}</span>
            <span
              className={
                state === 'connected'
                  ? 'text-status-success'
                  : 'text-background-20'
              }
            >
              {l10n.getString(
                state === 'connected'
                  ? 'diagnostics_pair-current-connected'
                  : 'diagnostics_pair-current-saved'
              )}
            </span>
          </>
        ) : (
          <span className="text-background-20">
            {l10n.getString(
              state === 'unpaired'
                ? 'diagnostics_pair-card-unpaired'
                : 'diagnostics_pair-card-unknown'
            )}
          </span>
        )}
      </div>
      {otherSource && (
        <span className="text-status-warning">
          {l10n.getString('diagnostics_pair-current-source')}{' '}
          {describe(otherSource)}
        </span>
      )}
    </div>
  );
}

export function PairReceiverDialog({
  tracker,
  current,
  receivers,
  onReadback,
  onClose,
}: {
  tracker: PairDevice;
  current: CurrentPairing;
  receivers: PairDevice[];
  onReadback: (
    device: PairDevice,
    fields: FirmwareInfo,
    receiver?: PairDevice
  ) => void;
  onClose: () => void;
}) {
  const { l10n } = useLocalization();
  const { isConnected, sendDiagnostic, useDiagnosticPacket } = useDiagnostics();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<PairDevice>();
  const [response, setResponse] = useState<SmolPairResponseT | null>(null);
  const [originalChannel, setOriginalChannel] = useState(-1);
  const [timedOut, setTimedOut] = useState(false);
  const pending = useRef<{ id: number; timer: number; receiver: PairDevice }>();
  const selected = selectReceiver(receivers, choice);
  const pairedReceiver = selected ?? choice;
  const trackerInfo = useMemo(
    () => readPairInfo(response?.trackerInfo),
    [response?.trackerInfo]
  );
  const receiverInfo = useMemo(
    () => readPairInfo(response?.receiverInfo),
    [response?.receiverInfo]
  );
  const step = response && steps[response.stage];
  const status = response?.status;
  const {
    working,
    succeeded,
    savedOnly,
    waiting,
    missingImu,
    savedWithoutImu,
    progress,
    title,
  } = pairingView(response, trackerInfo?.imu, timedOut, step?.progress ?? 0);
  const result = timedOut
    ? 'diagnostics_pair-timeout'
    : status !== undefined && !working
      ? (messages[status] ?? 'diagnostics_pair-failed')
      : null;
  const showChannels =
    response &&
    response.stage !== SmolPairStage.CHECKING &&
    status !== SmolPairStatus.ERROR;
  const trackerChannel = response?.trackerChannel ?? -1;
  const receiverChannel = response?.receiverChannel ?? -1;
  const unknown = l10n.getString('diagnostics_pair-unknown');
  const channelChanged =
    originalChannel >= 0 &&
    trackerChannel >= 0 &&
    originalChannel !== trackerChannel;
  const pendingHardwareId = l10n.getString(
    'diagnostics_usb-card-hardware-id-pending'
  );

  useDiagnosticPacket<SmolPairResponseT>(
    DiagnosticMessage.SmolPairResponse,
    (reply) => {
      const run = pending.current;
      if (!run || run.id !== reply.requestId) return;
      setResponse(reply);
      if (reply.stage === SmolPairStage.CHECKING_CHANNEL)
        setOriginalChannel(reply.trackerChannel);
      if (reply.status === SmolPairStatus.IN_PROGRESS) return;
      window.clearTimeout(run.timer);
      pending.current = undefined;
      const verified =
        reply.status === SmolPairStatus.CONNECTED ||
        reply.status === SmolPairStatus.NO_WIRELESS_DATA ||
        reply.status === SmolPairStatus.SUCCESS ||
        reply.status === SmolPairStatus.CHANNEL_MISMATCH;
      const fields = readPairInfo(reply.trackerInfo);
      const receiverFields = readPairInfo(reply.receiverInfo);
      diagnostic('pair.diagnosis', {
        requestId: run.id,
        port: tracker.port,
        portB: run.receiver.port,
        status: SmolPairStatus[reply.status],
        reason: pairingCause(reply, fields?.imu),
        ...firmwareFields(fields),
        receiverVersion: receiverFields?.firmware,
        trackerChannel:
          reply.trackerChannel >= 0 ? reply.trackerChannel : undefined,
        receiverChannel:
          reply.receiverChannel >= 0 ? reply.receiverChannel : undefined,
      });
      if (receiverFields?.pairedDevices)
        onReadback(run.receiver, receiverFields);
      if (fields)
        onReadback(tracker, fields, verified ? run.receiver : undefined);
    }
  );

  useEffect(() => {
    // Open after mount so StrictMode's mount replay doesn't hide the page twice.
    setOpen(true);
    return () => window.clearTimeout(pending.current?.timer);
  }, []);
  useEffect(() => {
    if (!isConnected && pending.current) {
      diagnostic('pair.interrupted', {
        requestId: pending.current.id,
        reason: 'disconnected',
      });
      window.clearTimeout(pending.current.timer);
      pending.current = undefined;
      setTimedOut(true);
    }
  }, [isConnected]);

  const start = () => {
    if (!selected || pending.current || !isConnected) return;
    const [id] = crypto.getRandomValues(new Uint32Array(1));
    const timer = window.setTimeout(() => {
      diagnostic('pair.interrupted', { requestId: id, reason: 'timeout' });
      pending.current = undefined;
      setTimedOut(true);
    }, 60000);
    setChoice(selected);
    pending.current = { id, timer, receiver: selected };
    setOriginalChannel(-1);
    setTimedOut(false);
    setResponse(new SmolPairResponseT(id, SmolPairStatus.IN_PROGRESS));
    sendDiagnostic(
      DiagnosticMessage.SmolPairRequest,
      new SmolPairRequestT(
        id,
        tracker.port,
        tracker.serial,
        selected.port,
        selected.serial
      )
    );
  };

  return (
    <BaseModal
      isOpen={open}
      closeable={!working}
      onRequestClose={onClose}
      contentLabel={l10n.getString('diagnostics_pair-title')}
      appendClasses="max-h-[90dvh] w-[min(34rem,calc(100%-1rem))] overflow-y-auto"
    >
      <div className="flex min-w-0 flex-col gap-4">
        <header className="flex flex-col gap-1">
          <Typography variant="section-title" id="diagnostics_pair-title" />
          {tracker.customName && (
            <Typography bold>{tracker.customName}</Typography>
          )}
          <Typography
            color="secondary"
            id="diagnostics_pair-tracker"
            vars={{
              port: tracker.port,
              hardwareId: tracker.hardwareId ?? pendingHardwareId,
            }}
          />
          <CurrentReceiver {...current} />
        </header>
        <label className="flex flex-col gap-2">
          <Typography bold id="diagnostics_pair-select" />
          <select
            className="w-full rounded-lg bg-background-70 px-3 py-2 text-background-10 disabled:opacity-60"
            value={selected ? receiverKey(selected) : ''}
            disabled={working || !receivers.length}
            onChange={(event) => {
              const key = event.currentTarget.value;
              setChoice(
                receivers.find((receiver) => receiverKey(receiver) === key)
              );
              setResponse(null);
              setTimedOut(false);
            }}
          >
            <option value="" disabled>
              {l10n.getString('diagnostics_pair-select-placeholder')}
            </option>
            {receivers.map((receiver) => (
              <option key={receiverKey(receiver)} value={receiverKey(receiver)}>
                {receiver.customName && receiver.customName + ' · '}
                {l10n.getString('diagnostics_pair-receiver-option', {
                  port: receiver.port,
                  hardwareId: receiver.hardwareId ?? pendingHardwareId,
                })}
              </option>
            ))}
          </select>
        </label>
        {!receivers.length && (
          <Typography color="secondary" id="diagnostics_pair-no-receivers" />
        )}
        {selected && !step && (
          <Typography color="secondary" id="diagnostics_pair-replace" />
        )}
        {step && (
          <div
            className="flex flex-col gap-2 rounded-lg bg-background-70 p-3"
            role="status"
          >
            <div className="flex items-baseline justify-between gap-2">
              <Typography
                bold
                color={succeeded ? 'text-status-success' : 'primary'}
                id={title}
              />
              <span className="text-sm tabular-nums">{progress}%</span>
            </div>
            <div
              role="progressbar"
              aria-label={l10n.getString('diagnostics_pair-progress')}
              aria-valuenow={progress}
              aria-valuetext={l10n.getString(
                working && !waiting ? step.id : title
              )}
              className="h-2 overflow-hidden rounded-full bg-background-50"
            >
              <div
                className={`h-full rounded-full transition-[width] ${working || savedWithoutImu ? 'bg-accent-background-20' : succeeded ? 'bg-status-success' : savedOnly ? 'bg-status-warning' : 'bg-status-critical'}`}
                style={{ width: `${progress}%` }}
              />
            </div>
            {working &&
              (waiting ? (
                <WaitingForPose missingImu={missingImu} />
              ) : (
                <Typography color="secondary" id={step.id} />
              ))}
            {result &&
              response &&
              (savedWithoutImu ? (
                <div className="flex flex-col gap-2">
                  <Typography bold id="diagnostics_pair-no-imu-board" />
                  <Typography id="diagnostics_pair-no-imu-verify" />
                  <Typography
                    color="secondary"
                    id="diagnostics_pair-no-imu-check"
                  />
                </div>
              ) : succeeded ? (
                <div className="flex flex-col gap-1">
                  {pairedReceiver && (
                    <span className="break-words text-xl font-semibold text-status-success">
                      {pairedReceiver.customName ??
                        pairedReceiver.hardwareId ??
                        pairedReceiver.port}
                    </span>
                  )}
                  <Typography id={result} />
                </div>
              ) : (
                <PairingDiagnosis
                  reply={response}
                  timedOut={timedOut}
                  fallback={result}
                  imu={trackerInfo?.imu?.split('|')[0].trim()}
                />
              ))}
            {(showChannels ||
              trackerInfo?.firmware ||
              receiverInfo?.firmware) && (
              <details
                key={working ? 'progress' : 'result'}
                open={!working && !succeeded && !savedWithoutImu}
                className="text-sm text-background-20"
              >
                <summary className="cursor-pointer font-medium">
                  {l10n.getString('diagnostics_pair-details')}
                </summary>
                <div className="mt-2 flex flex-col gap-2 [overflow-wrap:anywhere]">
                  {showChannels && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-md bg-background-80 px-3 py-2">
                          <Typography
                            color="secondary"
                            id="diagnostics_pair-tracker-channel"
                          />
                          <Typography bold>
                            {channelChanged && `${originalChannel} → `}
                            {trackerChannel >= 0
                              ? formatChannel(trackerChannel)
                              : unknown}
                          </Typography>
                        </div>
                        <div className="rounded-md bg-background-80 px-3 py-2">
                          <Typography
                            color="secondary"
                            id="diagnostics_pair-receiver-channel"
                          />
                          <Typography bold>
                            {receiverChannel >= 0
                              ? formatChannel(receiverChannel)
                              : unknown}
                          </Typography>
                        </div>
                      </div>
                      {(trackerChannel < 0 || receiverChannel < 0) && (
                        <Typography
                          color="text-status-warning"
                          id="diagnostics_pair-channel-unknown"
                        />
                      )}
                    </>
                  )}
                  {trackerInfo?.firmware && (
                    <Typography
                      id="diagnostics_pair-tracker-version"
                      vars={{ version: trackerInfo.firmware }}
                    />
                  )}
                  {receiverInfo?.firmware && (
                    <Typography
                      id="diagnostics_pair-receiver-version"
                      vars={{ version: receiverInfo.firmware }}
                    />
                  )}
                </div>
              </details>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            disabled={working}
            onClick={onClose}
            id="serial_detection-close"
          />
          <Button
            variant="primary"
            disabled={
              !selected ||
              working ||
              succeeded ||
              savedWithoutImu ||
              !isConnected
            }
            onClick={start}
            id="diagnostics_pair-start"
          />
        </div>
      </div>
    </BaseModal>
  );
}
