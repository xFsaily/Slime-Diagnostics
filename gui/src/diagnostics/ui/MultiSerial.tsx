import { useEffect, useRef, useState, useReducer } from 'react';
import { useLocalization } from '@fluent/react';
import { fileSave } from 'browser-fs-access';
import {
  DiagnosticMessage,
  SmolConsoleRequestT,
  type SmolConsoleResponseT,
} from '@/diagnostics/generated/diagnostics_generated';
import { useDiagnostics } from '@/diagnostics/provider';
import { BaseModal } from '@/components/commons/BaseModal';
import { Button } from '@/components/commons/Button';
import {
  SerialWorkspace,
  type ConsoleDevice,
  type Session,
  type LogLine,
  live,
  timeline,
  timestamp,
  exportText,
} from './serial-workspace';

export function useSerialWorkspace(devices: ConsoleDevice[], blocked: boolean) {
  const { l10n } = useLocalization();
  const { sendDiagnostic, useDiagnosticPacket, isConnected } = useDiagnostics();
  const [, render] = useReducer((value: number) => value + 1, 0);
  const api = useRef({ sendDiagnostic, l10n, devices, blocked, isConnected });
  api.current = { sendDiagnostic, l10n, devices, blocked, isConnected };
  const [hub] = useState(
    () =>
      new SerialWorkspace(
        (s, action, command) => {
          const target = s.target;
          if (api.current.isConnected)
            api.current.sendDiagnostic(
              DiagnosticMessage.SmolConsoleRequest,
              new SmolConsoleRequestT(
                s.id,
                target.port,
                target.serial ?? null,
                target.arrival ?? null,
                action,
                command ?? null
              )
            );
        },
        render,
        (state) => api.current.l10n.getString('multi_serial-' + state)
      )
  );
  useDiagnosticPacket<SmolConsoleResponseT>(
    DiagnosticMessage.SmolConsoleResponse,
    (packet) => {
      if (typeof packet.port === 'string' && typeof packet.state === 'string')
        hub.receive(
          packet.session,
          packet.port,
          packet.state,
          typeof packet.text === 'string' ? packet.text : '',
          packet.timeMs
        );
    }
  );
  useEffect(() => {
    const tick = () => {
      const current = api.current;
      hub.check(current.devices, current.isConnected, current.blocked);
    };
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(timer);
      hub.release();
    };
  }, [hub]);
  useEffect(() => {
    if (!isConnected) hub.check([], false, true);
  }, [isConnected, hub]);
  return hub;
}

function ConsoleLog({
  sessions,
  paused,
  merged = false,
}: {
  sessions: Session[];
  paused: boolean;
  merged?: boolean;
}) {
  const { l10n } = useLocalization();
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [rows, setRows] = useState<LogLine[]>(() =>
    timeline(sessions).slice(-400)
  );
  useEffect(() => {
    const sync = () => {
      if (paused) return;
      const next = merged
        ? timeline(
            sessions.map((s) => ({ ...s, lines: s.lines.slice(-400) }))
          ).slice(-400)
        : sessions[0].lines.slice(-400);
      setRows((prev) =>
        prev.length === next.length &&
        prev.at(-1) === next.at(-1) &&
        prev[0] === next[0]
          ? prev
          : next
      );
    };
    sync();
    const timer = window.setInterval(sync, 120);
    return () => window.clearInterval(timer);
  }, [sessions, paused, merged]);
  useEffect(() => {
    if (box.current && following.current)
      box.current.scrollTop = box.current.scrollHeight;
  }, [rows]);
  return (
    <div
      ref={box}
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        following.current =
          el.scrollHeight - el.scrollTop - el.clientHeight < 32;
      }}
      className={
        'select-text overflow-auto rounded-lg bg-background-90 p-3 font-mono text-sm leading-5 text-background-10 ' +
        (merged ? 'h-[42vh]' : 'h-56')
      }
    >
      {!rows.length && (
        <span className="text-background-30">
          {l10n.getString('multi_serial-wait')}
        </span>
      )}
      {rows.map((r) => (
        <div
          key={r.number}
          className="whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          <span className="text-background-30">{timestamp(r.time)} </span>
          {merged && (
            <strong className="text-accent-background-10">[{r.port}] </strong>
          )}
          <span
            className={
              r.text.startsWith('→')
                ? 'text-status-success'
                : r.text.startsWith('· ')
                  ? 'text-status-warning'
                  : ''
            }
          >
            {r.text}
          </span>
        </div>
      ))}
    </div>
  );
}

function Save({
  sessions,
  all = false,
}: {
  sessions: Session[];
  all?: boolean;
}) {
  const [error, setError] = useState(false);
  const { l10n } = useLocalization();
  async function save() {
    setError(false);
    try {
      const blob = new Blob([exportText(sessions)], {
        type: 'text/plain;charset=utf-8',
      });
      await fileSave(blob, {
        fileName:
          'SlimeVR-' +
          (all ? 'serial' : sessions[0].target.port) +
          '-' +
          Date.now() +
          '.txt',
        extensions: ['.txt'],
      });
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError')) setError(true);
    }
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => void save()}
        id={all ? 'multi_serial-save-all' : 'settings-serial-save_logs'}
      />
      {error && (
        <span className="text-status-critical">
          {l10n.getString('multi_serial-save-error')}
        </span>
      )}
    </>
  );
}

type ConsoleProps = {
  hub: SerialWorkspace;
  devices: ConsoleDevice[];
  flash: (device: ConsoleDevice) => void;
  canFlash: (device: ConsoleDevice) => boolean;
};

export function ConsolePanel({
  hub,
  devices,
  s,
  flash,
  canFlash,
  inline = false,
}: ConsoleProps & { s: Session; inline?: boolean }) {
  const { l10n } = useLocalization();
  const [, update] = useReducer((n: number) => n + 1, 0);
  const [warn, setWarn] = useState(false);
  const accepted = useRef(false);
  const target = devices.find((d) => d.key === s.target.key) ?? s.target;
  const ready = s.state === 'open';
  const submit = () => {
    if (!s.draft.trim() || !ready) return;
    if (
      !accepted.current &&
      !/^(info|list|uptime|help|meow)$/i.test(s.draft.trim())
    ) {
      setWarn(true);
      return;
    }
    if (hub.send(s, s.draft.trim())) {
      s.draft = '';
      update();
    }
  };
  const canRetry = devices.some((d) => d.key === s.target.key);
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl bg-background-70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <strong
            className={
              'rounded-md px-2 py-1 text-white ' +
              (target.receiver ? 'bg-blue-700' : 'bg-accent-background-30')
            }
          >
            {target.port}
          </strong>
          <strong className="break-all">{target.name}</strong>
          {target.hardwareId && (
            <span className="select-text font-mono text-sm text-background-20">
              {target.hardwareId}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            className={
              ready
                ? 'text-status-success'
                : live(s)
                  ? 'text-status-warning'
                  : 'text-status-critical'
            }
          >
            {l10n.getString('multi_serial-' + s.state)}
          </span>
          {!live(s) && canRetry && (
            <Button
              variant="secondary"
              onClick={() => hub.open(target, s.pinned, s)}
              id="multi_serial-retry"
            />
          )}
          {!inline && (
            <Button
              variant="secondary"
              onClick={() => hub.remove(s)}
              id="multi_serial-close-one"
            />
          )}
        </div>
      </div>
      <ConsoleLog sessions={[s]} paused={s.paused} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="secondary"
          disabled={!ready}
          onClick={() => hub.send(s, 'reboot')}
          id="settings-serial-reboot"
        />
        {canFlash(target) && (
          <Button
            variant="secondary"
            disabled={!ready}
            onClick={() => flash(target)}
            id="diagnostics_uf2-open"
          />
        )}
        <Button
          variant="secondary"
          disabled={!ready}
          onClick={() => hub.send(s, 'meow')}
          id="settings-serial-meow"
        />
        <Button
          variant="secondary"
          onClick={() => {
            s.paused = !s.paused;
            update();
          }}
          id={s.paused ? 'multi_serial-resume' : 'multi_serial-pause'}
        />
        <Button
          variant="secondary"
          onClick={() => hub.clear(s)}
          id="multi_serial-clear"
        />
        <Save sessions={[s]} />
      </div>
      <div className="flex gap-2">
        <input
          className="w-full min-w-0 flex-1 rounded-lg bg-background-60 px-3 py-2 text-background-10"
          disabled={!ready}
          maxLength={512}
          value={s.draft}
          autoComplete="off"
          spellCheck={false}
          aria-label={
            target.port +
            ' ' +
            l10n.getString('settings-serial-send_command-placeholder')
          }
          placeholder={
            target.port +
            '  ·  ' +
            l10n.getString('settings-serial-send_command-placeholder')
          }
          onChange={(e) => {
            s.draft = e.target.value;
            setWarn(false);
            update();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button
          variant="primary"
          disabled={!ready || !s.draft.trim()}
          onClick={submit}
          id="settings-serial-send_command"
        />
      </div>
      {warn && ready && (
        <div className="flex flex-wrap items-center gap-2 text-status-warning">
          {l10n.getString('multi_serial-warn', { port: target.port })}
          <Button
            variant="secondary"
            onClick={() => {
              accepted.current = true;
              setWarn(false);
              submit();
            }}
            id="settings-serial-send_command-warning-ok"
          />
          <Button
            variant="secondary"
            onClick={() => setWarn(false)}
            id="settings-serial-send_command-warning-cancel"
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm text-background-20">
        {target.serial && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={s.state === 'dfu'}
              checked={s.reconnect}
              onChange={(e) => {
                s.reconnect = e.target.checked;
                update();
              }}
            />
            {l10n.getString('multi_serial-reconnect')}
          </label>
        )}
        {s.paused && (
          <span className="text-status-warning">
            {l10n.getString('multi_serial-paused')}
          </span>
        )}
        {s.dropped > 0 && (
          <span>
            {l10n.getString('multi_serial-dropped', { count: s.dropped })}
          </span>
        )}
      </div>
    </section>
  );
}

export function MultiSerial(
  props: ConsoleProps & { reading?: string; hidden: boolean }
) {
  const { hub, devices } = props;
  const { l10n } = useLocalization();
  const [open, setOpen] = useState(false);
  const [merged, setMerged] = useState(false);
  const [paused, setPaused] = useState(false);
  const sessions = hub.sessions;
  const active = sessions.filter(live).length;
  const minimize = () => setOpen(false);
  return (
    <>
      <Button
        variant="secondary"
        icon={
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="2" y="4" width="20" height="16" rx="3" />
            <path d="m6 9 3 3-3 3m6 0h5" />
          </svg>
        }
        aria-haspopup="dialog"
        onClick={() => {
          for (const s of sessions) s.pinned = true;
          setOpen(true);
        }}
      >
        {l10n.getString('multi_serial-title')}
        {sessions.length ? ' · ' + active + '/' + sessions.length : ''}
      </Button>
      <BaseModal
        isOpen={open && !props.hidden}
        onRequestClose={minimize}
        contentLabel={l10n.getString('multi_serial-title')}
        appendClasses="w-[min(94rem,calc(100vw-2rem))] max-h-[94dvh] overflow-y-auto"
      >
        <div className="flex min-w-0 flex-col gap-4">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-2xl font-bold">
                {l10n.getString('multi_serial-title')}
              </h2>
              <span className="text-status-success">
                {l10n.getString('multi_serial-count', { count: active })}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={minimize}
                id="multi_serial-minimize"
              />
              <Button
                variant="secondary"
                onClick={() => {
                  for (const s of [...sessions]) hub.remove(s);
                  setPaused(false);
                  setMerged(false);
                  minimize();
                }}
                id="multi_serial-close"
              />
            </div>
          </header>
          <div className="flex flex-col gap-2 rounded-lg bg-background-70 p-3">
            <div className="text-background-20">
              {l10n.getString(
                devices.length ? 'multi_serial-select' : 'multi_serial-empty'
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {devices.map((d) => {
                const session = sessions.find((s) => s.target.key === d.key);
                const pending = props.reading === d.port;
                return (
                  <Button
                    key={d.key}
                    variant={session ? 'primary' : 'secondary'}
                    disabled={
                      pending ||
                      !!session ||
                      sessions.some((s) => s.target.port === d.port && live(s))
                    }
                    onClick={() => hub.open(d, true)}
                  >
                    {session ? '✓ ' : pending ? '… ' : '＋ '}
                    {d.port} · {d.name}
                    {d.hardwareId ? ' · ' + d.hardwareId : ''}
                  </Button>
                );
              })}
            </div>
          </div>
          {sessions.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={merged ? 'secondary' : 'primary'}
                    aria-pressed={!merged}
                    onClick={() => setMerged(false)}
                    id="multi_serial-split"
                  />
                  <Button
                    variant={merged ? 'primary' : 'secondary'}
                    aria-pressed={merged}
                    onClick={() => setMerged(true)}
                    id="multi_serial-merged"
                  />
                  {merged && (
                    <Button
                      variant="secondary"
                      onClick={() => setPaused(!paused)}
                      id={paused ? 'multi_serial-resume' : 'multi_serial-pause'}
                    />
                  )}
                </div>
                <Save sessions={sessions} all />
              </div>
              {merged ? (
                <ConsoleLog merged sessions={sessions} paused={paused} />
              ) : (
                <div
                  className={
                    'grid items-start gap-3 ' +
                    (sessions.length > 1
                      ? 'grid-cols-1 lg:grid-cols-2'
                      : 'grid-cols-1')
                  }
                >
                  {sessions.map((s) => (
                    <ConsolePanel key={s.id} {...props} s={s} />
                  ))}
                </div>
              )}
              <p className="text-sm text-background-20">
                {l10n.getString('multi_serial-note')}
              </p>
            </>
          )}
        </div>
      </BaseModal>
    </>
  );
}
