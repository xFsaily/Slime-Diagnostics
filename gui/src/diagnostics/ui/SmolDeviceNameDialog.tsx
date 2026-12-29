import { useLocalization } from '@fluent/react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  DiagnosticMessage,
  SmolTrackerNameRequestT,
  type SmolTrackerNameResponseT,
} from '@/diagnostics/generated/diagnostics_generated';
import { BaseModal } from '@/components/commons/BaseModal';
import { Button } from '@/components/commons/Button';
import { InputInside } from '@/components/commons/Input';
import { Typography } from '@/components/commons/Typography';
import { useDiagnostics } from '@/diagnostics/provider';
import { diagnostic } from './diagnostic-log';

const maxSmolNameLength = 12;

export function SmolDeviceNameDialog({
  hardwareId,
  receiver,
  defaultName,
  customName,
  onSaved,
  onClose,
}: {
  hardwareId: string;
  receiver: boolean;
  defaultName: string;
  customName?: string;
  onSaved: (
    hardwareId: string,
    name: string | undefined,
    receiver: boolean
  ) => void;
  onClose: () => void;
}) {
  const { l10n } = useLocalization();
  const { isConnected, sendDiagnostic, useDiagnosticPacket } = useDiagnostics();
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<{ id: number; timeout: number }>();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(customName ?? '');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = draft.trim();
  const nameLength = [...name].length;
  const tooLong = nameLength > maxSmolNameLength;

  useDiagnosticPacket<SmolTrackerNameResponseT>(
    DiagnosticMessage.SmolTrackerNameResponse,
    (response) => {
      if (
        !pending.current ||
        response.requestId !== pending.current.id ||
        response.hardwareId !== hardwareId ||
        response.receiver !== receiver
      )
        return;
      window.clearTimeout(pending.current.timeout);
      pending.current = undefined;
      setSaving(false);
      diagnostic('device.rename', {
        hardwareId,
        receiver,
        status: response.success ? 'saved' : 'failed',
      });
      if (response.success) {
        onSaved(
          hardwareId,
          typeof response.name === 'string' ? response.name : undefined,
          receiver
        );
        onClose();
      } else {
        setFailed(true);
      }
    }
  );

  useEffect(() => {
    setOpen(true);
    return () => {
      if (pending.current) window.clearTimeout(pending.current.timeout);
    };
  }, []);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isConnected || pending.current || tooLong) return;
    if (name === (customName ?? '')) {
      onClose();
      return;
    }
    setSaving(true);
    setFailed(false);
    const [randomId] = crypto.getRandomValues(new Uint32Array(1));
    const id = randomId || 1;
    const timeout = window.setTimeout(() => {
      diagnostic('device.rename', { hardwareId, receiver, status: 'timeout' });
      pending.current = undefined;
      setSaving(false);
      setFailed(true);
    }, 6000);
    pending.current = { id, timeout };
    sendDiagnostic(
      DiagnosticMessage.SmolTrackerNameRequest,
      new SmolTrackerNameRequestT(id, hardwareId, name, receiver)
    );
  }

  const title = l10n.getString(
    receiver
      ? 'diagnostics_usb-rename-receiver'
      : 'diagnostics_usb-rename-tracker'
  );
  return (
    <BaseModal
      isOpen={open}
      closeable={!saving}
      onRequestClose={onClose}
      onAfterOpen={() => input.current?.focus()}
      contentLabel={title}
      appendClasses="w-full max-w-sm"
    >
      <form className="flex flex-col gap-4" onSubmit={save}>
        <Typography variant="section-title">{title}</Typography>
        <InputInside
          ref={input}
          label={l10n.getString('tracker-infos-display_name')}
          name="device-name"
          value={draft}
          onChange={(event) => setDraft(event.currentTarget.value)}
          placeholder={defaultName}
          disabled={saving}
        />
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Typography
            color="secondary"
            id={
              receiver
                ? 'diagnostics_usb-rename-receiver-reset-help'
                : 'diagnostics_usb-rename-reset-help'
            }
          />
          <Typography
            color={tooLong ? 'text-status-warning' : 'secondary'}
            id="diagnostics_usb-rename-length"
            vars={{ length: nameLength, limit: maxSmolNameLength }}
          />
        </div>
        {failed && (
          <div role="alert">
            <Typography
              color="text-status-warning"
              id="diagnostics_usb-rename-failed"
            />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={saving}
            id="diagnostics_usb-rename-cancel"
          />
          <Button
            type="submit"
            variant="primary"
            disabled={saving || !isConnected || tooLong}
            loading={saving}
            id="diagnostics_usb-rename-save"
          />
        </div>
      </form>
    </BaseModal>
  );
}
