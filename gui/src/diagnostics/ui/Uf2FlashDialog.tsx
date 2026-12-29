import { postUf2 } from '@/diagnostics/client';
import { useLocalization } from '@fluent/react';
import { useEffect, useRef, useState } from 'react';
import {
  DiagnosticMessage,
  SerialDevicesRequestT,
  SmolFirmwareReadRequestT,
  type SmolFirmwareReadResponseT,
} from '@/diagnostics/generated/diagnostics_generated';
import { BaseModal } from '@/components/commons/BaseModal';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { useDiagnostics } from '@/diagnostics/provider';
import {
  parseFirmwareReadout,
  type FirmwareInfo,
} from '@/diagnostics/firmware-info';
import {
  inspectUf2,
  MAX_UF2_BYTES,
  type Uf2Inspection,
} from '@/diagnostics/uf2-firmware';
import { diagnostic, firmwareFields } from './diagnostic-log';

export type Uf2FlashTarget = {
  port: string;
  receiver: boolean;
  serial: string;
  arrivedAt?: string;
  attachmentKey: string;
  firmwareTarget?: string;
};

const flashErrors = {
  unavailable: 'diagnostics_uf2-unavailable',
  format: 'diagnostics_uf2-file-format',
  family: 'diagnostics_uf2-file-family',
  application: 'diagnostics_uf2-file-application',
  identity: 'diagnostics_uf2-identity',
  drive: 'diagnostics_uf2-drive',
  layout: 'diagnostics_uf2-layout',
  write: 'diagnostics_uf2-write-error',
  busy: 'diagnostics_uf2-busy',
  dfu: 'diagnostics_uf2-dfu-error',
} as const;

const phaseMessages = {
  preparing: 'diagnostics_uf2-preparing',
  writing: 'diagnostics_uf2-writing',
  verifying: 'diagnostics_uf2-verifying',
  done: 'diagnostics_uf2-version-unread',
} as const;

export function Uf2FlashDialog({
  target,
  devices,
  onReadback,
  onClose,
}: {
  target: Uf2FlashTarget;
  devices: Uf2FlashTarget[];
  onReadback: (device: Uf2FlashTarget, fields: FirmwareInfo) => void;
  onClose: () => void;
}) {
  const { l10n } = useLocalization();
  const { isConnected, useDiagnosticPacket, sendDiagnostic } = useDiagnostics();
  const input = useRef<HTMLInputElement>(null);
  const latestDevices = useRef(devices);
  const sawRemoval = useRef(false);
  const pending = useRef<{
    id: number;
    finish: (response?: SmolFirmwareReadResponseT) => void;
  }>();
  const operation = useRef<AbortController>();
  const [traceId] = useState(
    () => crypto.getRandomValues(new Uint32Array(1))[0]
  );
  function trace(action: string, details: Record<string, unknown> = {}) {
    diagnostic('flash.' + action, {
      requestId: traceId,
      port: target.port,
      serial: target.serial,
      receiver: target.receiver,
      ...details,
    });
  }
  const [selection, setSelection] = useState<{
    file: File;
    inspection: Uf2Inspection;
  }>();
  const [reading, setReading] = useState(false);
  const [phase, setPhase] = useState<keyof typeof phaseMessages>();
  const [readback, setReadback] = useState<{ version: string; port: string }>();
  const [error, setError] = useState<string>();
  const working = phase !== undefined && phase !== 'done';

  useDiagnosticPacket<SmolFirmwareReadResponseT>(
    DiagnosticMessage.SmolFirmwareReadResponse,
    (response) => {
      if (pending.current?.id === response.requestId) {
        pending.current.finish(response);
      }
    }
  );

  useEffect(() => {
    latestDevices.current = devices;
    if (
      (phase === 'writing' || phase === 'verifying') &&
      !devices.some((device) => device.attachmentKey === target.attachmentKey)
    ) {
      sawRemoval.current = true;
    }
  }, [devices, phase, target.attachmentKey]);

  useEffect(
    () => () => {
      if (operation.current) trace('interrupted');
      operation.current?.abort();
      pending.current?.finish();
    },
    []
  );

  const inspection = selection?.inspection;
  const fileInfo =
    inspection && !('error' in inspection) ? inspection : undefined;
  const imageError =
    inspection && 'error' in inspection ? inspection.error : undefined;
  const deviceTarget = target.firmwareTarget?.toLowerCase();
  const differentTarget =
    !!fileInfo?.target && !!deviceTarget && fileInfo.target !== deviceTarget;
  const deviceAvailable =
    isConnected &&
    devices.some((device) => device.attachmentKey === target.attachmentKey);
  const ready =
    !!fileInfo && deviceAvailable && !working && !reading && phase !== 'done';

  async function chooseFile(file: File) {
    setReading(true);
    setError(undefined);
    setSelection(undefined);
    try {
      const inspection: Uf2Inspection =
        file.name.toLowerCase().endsWith('.uf2') && file.size <= MAX_UF2_BYTES
          ? inspectUf2(new Uint8Array(await file.arrayBuffer()))
          : { error: 'format' };
      setSelection({ file, inspection });
      trace(
        'inspect',
        'error' in inspection
          ? { error: inspection.error, size: file.size }
          : {
              size: file.size,
              version: inspection.version,
              target: inspection.target,
              startAddress: inspection.firstAddress,
              endAddress: inspection.endAddress,
            }
      );
    } catch {
      trace('inspect', { error: 'read' });
      setSelection({ file, inspection: { error: 'format' } });
    } finally {
      setReading(false);
    }
  }

  function requestFirmware(device: Uf2FlashTarget, enterDfu: boolean) {
    return new Promise<SmolFirmwareReadResponseT | undefined>((resolve) => {
      const [id] = crypto.getRandomValues(new Uint32Array(1));
      const timer = window.setTimeout(() => pending.current?.finish(), 4500);
      pending.current = {
        id,
        finish: (response) => {
          window.clearTimeout(timer);
          pending.current = undefined;
          resolve(response);
        },
      };
      sendDiagnostic(
        DiagnosticMessage.SmolFirmwareReadRequest,
        new SmolFirmwareReadRequestT(
          id,
          device.port,
          device.serial,
          device.arrivedAt ?? null,
          enterDfu,
          !enterDfu
        )
      );
    });
  }

  async function verifyFirmware(signal: AbortSignal) {
    setPhase('verifying');
    trace('verifying');
    const deadline = performance.now() + 18000;
    while (!signal.aborted && performance.now() < deadline) {
      sendDiagnostic(
        DiagnosticMessage.SerialDevicesRequest,
        new SerialDevicesRequestT()
      );
      await new Promise<void>((resolve) => window.setTimeout(resolve, 1000));
      if (signal.aborted) return;
      // A reflash can change the COM number and even the device's role.
      const matches = latestDevices.current.filter(
        (device) => device.serial.toUpperCase() === target.serial.toUpperCase()
      );
      if (matches.length !== 1) continue;
      const [device] = matches;
      if (!sawRemoval.current && device.attachmentKey === target.attachmentKey)
        continue;
      const response = await requestFirmware(device, false);
      if (signal.aborted) return;
      const fields =
        typeof response?.rawOutput === 'string'
          ? parseFirmwareReadout(response.rawOutput)
          : null;
      if (fields?.firmware) {
        trace('readback', { port: device.port, ...firmwareFields(fields) });
        onReadback(device, fields);
        setReadback({ version: fields.firmware, port: device.port });
        setPhase('done');
        return;
      }
    }
    if (!signal.aborted) {
      trace('readback', { status: 'unconfirmed' });
      setPhase('done');
    }
  }

  async function flash() {
    if (!ready || !selection || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    sawRemoval.current = false;
    setError(undefined);
    setPhase('preparing');
    trace('preparing', {
      version: fileInfo?.version,
      target: fileInfo?.target,
    });
    try {
      const { token } = await postUf2<{ token: string }>(
        'prepare',
        { port: target.port, serial: target.serial },
        selection.file
      );
      if (controller.signal.aborted) return;
      if (
        !latestDevices.current.some(
          (device) => device.attachmentKey === target.attachmentKey
        )
      ) {
        throw new Error('identity');
      }
      trace('dfu_requested');
      const response = await requestFirmware(target, true);
      if (controller.signal.aborted) return;
      if (response?.portBusy) throw new Error('busy');
      if (!response?.dfuSent) throw new Error('dfu');
      setPhase('writing');
      trace('dfu_sent');
      await postUf2('write', { token });
      trace('written');
      if (!controller.signal.aborted) await verifyFirmware(controller.signal);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const reason = failure instanceof Error ? failure.message : '';
      trace('failed', {
        error: Object.hasOwn(flashErrors, reason) ? reason : 'unknown',
      });
      setError(
        flashErrors[reason as keyof typeof flashErrors] ??
          'diagnostics_uf2-write-error'
      );
      setPhase(undefined);
    } finally {
      operation.current = undefined;
    }
  }

  async function retryReadback() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    try {
      await verifyFirmware(controller.signal);
    } finally {
      operation.current = undefined;
    }
  }

  let result = error;
  if (!result && phase) result = phaseMessages[phase];
  if (readback) result = 'diagnostics_uf2-verified';
  if (!result && imageError) result = flashErrors[imageError];
  if (!result && !deviceAvailable) result = 'diagnostics_uf2-identity';
  if (!result && fileInfo) {
    result = differentTarget
      ? 'diagnostics_uf2-different-target'
      : 'diagnostics_uf2-file-ready';
  }
  const showWarning =
    (!phase && (error || imageError || !deviceAvailable || differentTarget)) ||
    (phase === 'done' && !readback);

  return (
    <BaseModal
      isOpen
      onRequestClose={onClose}
      closeable={!working}
      contentLabel={l10n.getString('diagnostics_uf2-title')}
      appendClasses="max-h-[90dvh] w-[min(36rem,calc(100%-1rem))] overflow-y-auto"
    >
      <div className="flex min-w-0 flex-col gap-4">
        <header className="flex flex-col gap-1">
          <Typography variant="section-title" id="diagnostics_uf2-title" />
          <Typography
            color="secondary"
            id="diagnostics_uf2-device"
            vars={{
              device: l10n.getString(
                target.receiver
                  ? 'diagnostics_usb-device-receiver'
                  : 'diagnostics_usb-device-tracker'
              ),
              port: target.port,
              serial: target.serial,
            }}
          />
          {deviceTarget && (
            <Typography
              color="secondary"
              id="diagnostics_uf2-current-target"
              vars={{ target: deviceTarget }}
            />
          )}
        </header>
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-background-30 bg-background-70 p-4 text-center">
          <input
            ref={input}
            type="file"
            accept=".uf2"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void chooseFile(file);
            }}
          />
          <Button
            variant="secondary"
            disabled={working || reading || phase === 'done'}
            id="diagnostics_uf2-choose"
            onClick={() => input.current?.click()}
          />
          <Typography color="secondary" id="diagnostics_uf2-format" />
          {selection && (
            <p className="max-w-full text-sm [overflow-wrap:anywhere]">
              {selection.file.name}
            </p>
          )}
        </div>
        {fileInfo && (fileInfo.target || fileInfo.version) && (
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-background-70 p-3 text-sm [overflow-wrap:anywhere]">
            {(
              [
                ['diagnostics_usb-target', fileInfo.target],
                ['diagnostics_usb-firmware', fileInfo.version],
                ['diagnostics_usb-fw-commit', fileInfo.commit],
                ['diagnostics_usb-fw-build', fileInfo.buildTime],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-background-30">{l10n.getString(label)}</dt>
                <dd>
                  {value ?? l10n.getString('diagnostics_uf2-metadata-missing')}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {fileInfo && !fileInfo.target && !fileInfo.version && (
          <Typography color="secondary" id="diagnostics_uf2-no-metadata" />
        )}
        {result && (
          <div role="status">
            <Typography
              id={result}
              vars={readback}
              color={
                readback
                  ? 'text-status-success'
                  : showWarning
                    ? 'text-status-warning'
                    : 'primary'
              }
            />
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            disabled={working}
            onClick={onClose}
            id="serial_detection-close"
          />
          {phase === 'done' ? (
            !readback && (
              <Button
                variant="primary"
                disabled={!isConnected}
                onClick={() => void retryReadback()}
                id="diagnostics_uf2-retry-version"
              />
            )
          ) : (
            <Button
              variant="primary"
              disabled={!ready}
              onClick={() => void flash()}
              id="diagnostics_uf2-write"
            />
          )}
        </div>
      </div>
    </BaseModal>
  );
}
