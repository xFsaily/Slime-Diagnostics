import { useLocalization } from '@fluent/react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { BugIcon } from '@/components/commons/icon/BugIcon';
import {
  SettingsPageLayout,
  SettingsPagePaneLayout,
} from '@/components/settings/SettingsPageLayout';
import {
  trackerLogStorage,
  deepCapture,
  deepStorage,
  exportDeepLogs,
  type DeepReport,
  trackerMonitoring,
  trackerRetention,
  type TrackerStorageReport,
} from './diagnostic-log';
import { ExportDiagnostics } from './ExportDiagnostics';

function formatBytes(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = 0;
  while (bytes >= 1000 && index < units.length - 1) {
    bytes /= 1000;
    index++;
  }
  return (
    bytes.toLocaleString(undefined, { maximumFractionDigits: 2 }) +
    ' ' +
    units[index]
  );
}

function MonitorToggle() {
  const { l10n } = useLocalization();
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    trackerMonitoring().then(
      (value) => {
        if (active) setEnabled(value);
      },
      () => {
        if (active) setError(true);
      }
    );
    return () => {
      active = false;
    };
  }, []);
  async function change() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      setEnabled(
        await trackerMonitoring(enabled === undefined ? undefined : !enabled)
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <label
          htmlFor="tracker-monitor-toggle"
          className="text-section-title text-background-10 cursor-pointer"
        >
          {l10n.getString('tracker-logs-switch')}
        </label>
        {enabled === undefined ? (
          error ? (
            <Button
              variant="secondary"
              id="tracker-logs-retry"
              onClick={() => void change()}
            />
          ) : (
            <span>…</span>
          )
        ) : (
          <div className="flex items-center gap-3">
            <Typography
              color="secondary"
              id={enabled ? 'tracker-logs-enabled' : 'tracker-logs-disabled'}
            />
            <button
              type="button"
              id="tracker-monitor-toggle"
              role="switch"
              aria-checked={enabled}
              aria-label={l10n.getString('tracker-logs-switch')}
              aria-describedby="tracker-monitor-hint"
              disabled={busy}
              onClick={() => void change()}
              className={`relative h-6 w-12 rounded-full transition-colors focus-visible:ring-2 disabled:opacity-60 ${enabled ? 'bg-accent-background-30' : 'bg-background-50'}`}
            >
              <span
                className={`absolute top-1 h-4 w-4 rounded-full bg-background-10 ${enabled ? 'right-1' : 'left-1'}`}
              />
            </button>
          </div>
        )}
      </div>
      <div role="status" id="tracker-monitor-hint">
        <Typography
          color={error ? 'text-status-warning' : 'secondary'}
          id={error ? 'tracker-logs-switch-error' : 'tracker-logs-switch-info'}
        />
      </div>
    </section>
  );
}

function DeepCapturePanel() {
  const [report, setReport] = useState<DeepReport>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    if (busy) return;
    const id = ++generation.current;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const status = await deepCapture('status');
        if (id === generation.current) {
          setReport(status);
          setFailed(false);
        }
      } catch {
        if (id === generation.current) setFailed(true);
      }
      if (id === generation.current)
        timer = setTimeout(() => void poll(), 1500);
    }
    void poll();
    return () => {
      generation.current++;
      clearTimeout(timer);
    };
  }, [busy]);

  async function toggle() {
    if (!report?.available || busy) return;
    generation.current++;
    setBusy(true);
    setFailed(false);
    try {
      setReport(await deepCapture(report.running ? 'stop' : 'start'));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const recording = report?.running;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-background-60 bg-background-90 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Typography id="tracker-deep-title" variant="section-title" />
          <Typography
            color={recording ? 'text-status-warning' : 'secondary'}
            id={
              report?.error === 'stale'
                ? 'tracker-deep-stale'
                : recording
                  ? 'tracker-deep-on'
                  : 'tracker-deep-off'
            }
          />
        </div>
        <Button
          variant={recording ? 'primary' : 'secondary'}
          disabled={!report?.available || busy}
          loading={busy}
          onClick={() => void toggle()}
          id={recording ? 'tracker-deep-stop' : 'tracker-deep-start'}
        />
      </div>
      <Typography id="tracker-deep-info" color="secondary" />
      {report && !report.available && (
        <Typography color="secondary" id="tracker-deep-unavailable" />
      )}
      {report && (recording || report.path.endsWith('.gz')) && (
        <div className="flex flex-col gap-1">
          <Typography
            id="tracker-deep-stats"
            vars={{
              elapsed: String(report.elapsed),
              reports: String(report.reports),
              frames: String(report.frames),
              size: formatBytes(report.bytes),
            }}
          />
          {report.dropped > 0 && (
            <Typography
              color="text-status-warning"
              id="tracker-deep-drop"
              vars={{ count: String(report.dropped) }}
            />
          )}
        </div>
      )}
      {report?.path && (
        <code className="select-text break-all text-sm text-background-20">
          {report.path}
        </code>
      )}
      {(failed || report?.error === 'write' || report?.error === 'space') && (
        <div role="alert">
          <Typography
            color="text-status-warning"
            id={
              report?.error === 'space'
                ? 'tracker-deep-space'
                : 'tracker-deep-failed'
            }
          />
        </div>
      )}
      <DeepStorage recording={recording} switching={busy} />
    </section>
  );
}

function useLogUsage<T>(
  read: (action: 'usage') => Promise<T>,
  clearing: boolean,
  recording?: boolean
) {
  const [usage, setUsage] = useState<T | null>();
  useEffect(() => {
    if (clearing) return;
    let active = true;
    let reading = false;
    async function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      try {
        const stats = await read('usage');
        if (active) setUsage(stats);
      } catch {
        if (active) setUsage(null);
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [read, clearing, recording]);
  return [usage, setUsage] as const;
}

function DeepStorage({
  recording,
  switching,
}: {
  recording?: boolean;
  switching: boolean;
}) {
  const { l10n } = useLocalization();
  const [busy, setBusy] = useState<'clear' | 'export'>();
  const [notice, setNotice] = useState<{ message: string; warning: boolean }>();
  const [usage, setUsage] = useLogUsage(
    deepStorage,
    busy === 'clear',
    recording
  );
  const disabled = !!busy || switching || !usage?.ready;
  async function manage(action: 'clear' | 'export') {
    if (disabled) return;
    setBusy(action);
    setNotice(undefined);
    try {
      if (action === 'clear') {
        const result = await deepStorage('clear');
        setUsage(result);
        setNotice({
          warning: result.partial,
          message: l10n.getString(
            result.partial
              ? 'tracker-logs-clear-partial'
              : 'tracker-deep-cleared',
            { size: formatBytes(result.removedBytes) }
          ),
        });
      } else {
        const result = await exportDeepLogs();
        if (result)
          setNotice({
            warning: false,
            message: l10n.getString('tracker-deep-exported', {
              files: String(result.files),
              name: result.name,
            }),
          });
      }
    } catch {
      setNotice({
        warning: true,
        message: l10n.getString(
          action === 'clear'
            ? 'tracker-logs-clear-error'
            : 'tracker-deep-export-error'
        ),
      });
    } finally {
      setBusy(undefined);
    }
  }
  return (
    <div className="flex flex-col gap-2 border-t border-background-60 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Typography color="secondary" id="tracker-deep-storage" />
          <div className="flex flex-wrap items-baseline gap-3">
            <span
              className="text-main-title text-background-10 tabular-nums"
              data-deep-log-size
            >
              {usage
                ? formatBytes(usage.bytes)
                : usage === null
                  ? l10n.getString('tracker-logs-unavailable')
                  : '…'}
            </span>
            {usage && (
              <Typography
                color="secondary"
                id="tracker-deep-count"
                vars={{
                  files: String(usage.files),
                  ready: String(usage.ready),
                }}
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={disabled}
            loading={busy === 'export'}
            onClick={() => void manage('export')}
            id="tracker-deep-export"
          />
          <Button
            variant="secondary"
            disabled={disabled}
            loading={busy === 'clear'}
            onClick={() => void manage('clear')}
            id="tracker-deep-clear"
          />
        </div>
      </div>
      <Typography color="secondary" id="tracker-deep-scope" />
      <div role="status" className="select-text break-words">
        {notice && (
          <Typography
            color={
              notice.warning ? 'text-status-warning' : 'text-status-success'
            }
          >
            {notice.message}
          </Typography>
        )}
      </div>
    </div>
  );
}

function TrackerStorage() {
  const { l10n } = useLocalization();
  const [clearing, setClearing] = useState(false);
  const [usage, setUsage] = useLogUsage(trackerLogStorage, clearing);
  const [result, setResult] = useState<TrackerStorageReport | null>();

  async function clear() {
    if (clearing || !usage?.files) return;
    setClearing(true);
    setResult(undefined);
    try {
      const stats = await trackerLogStorage('clear');
      setUsage(stats);
      setResult(stats);
    } catch {
      setResult(null);
    } finally {
      setClearing(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-lg bg-background-80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Typography color="secondary" id="tracker-logs-storage" />
          <div
            className="text-main-title text-background-10 tabular-nums"
            data-tracker-log-size
          >
            {usage
              ? formatBytes(usage.bytes)
              : usage === null
                ? l10n.getString('tracker-logs-unavailable')
                : '…'}
          </div>
        </div>
        <Button
          variant="secondary"
          disabled={clearing || !usage?.files}
          loading={clearing}
          onClick={() => void clear()}
          id="tracker-logs-clear"
        />
      </div>
      <Typography color="secondary" id="tracker-logs-clear-scope" />
      <div role="status">
        {result === null ? (
          <Typography
            color="text-status-warning"
            id="tracker-logs-clear-error"
          />
        ) : result ? (
          <Typography
            color={
              result.partial ? 'text-status-warning' : 'text-status-success'
            }
            id={
              result.partial
                ? 'tracker-logs-clear-partial'
                : 'tracker-logs-cleared'
            }
            vars={{ size: formatBytes(result.removedBytes) }}
          />
        ) : null}
      </div>
    </section>
  );
}

export function TrackerLogSettings() {
  const { l10n } = useLocalization();
  const [current, setCurrent] = useState<number>();
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<
    'loading' | 'ready' | 'saving' | 'saved' | 'failed'
  >('loading');

  useEffect(() => {
    let active = true;
    trackerRetention().then(
      (days) => {
        if (!active) return;
        setCurrent(days);
        setDraft(String(days));
        setState('ready');
      },
      () => active && setState('failed')
    );
    return () => {
      active = false;
    };
  }, []);

  const days = Number(draft);
  const valid = /^\d+$/.test(draft) && days > 0 && days <= 2147483647;
  const busy = state === 'loading' || state === 'saving';
  const shorter = valid && (current === undefined || days < current);
  const change = (value: string) => {
    setDraft(value);
    setState('ready');
  };
  async function save() {
    if (!valid || busy || days === current) return;
    setState('saving');
    try {
      const persisted = await trackerRetention(days);
      setCurrent(persisted);
      setDraft(String(persisted));
      setState('saved');
    } catch {
      setState('failed');
    }
  }

  return (
    <SettingsPageLayout>
      <SettingsPagePaneLayout icon={<BugIcon />} id="tracker-logs">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Typography
              variant="main-title"
              id="settings-sidebar-tracker-logs"
            />
            <Typography color="secondary" id="tracker-logs-description" />
          </div>
          <MonitorToggle />
          <TrackerStorage />
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label
              htmlFor="tracker-log-days"
              className="text-section-title text-background-10"
            >
              {l10n.getString('tracker-logs-days')}
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="tracker-log-days"
                type="number"
                min={1}
                step={1}
                required
                disabled={busy}
                aria-describedby="tracker-logs-notice"
                aria-invalid={!valid && !busy}
                className="w-28 rounded-md bg-background-90 px-4 py-2.5 text-standard text-background-10 focus:ring-2"
                value={draft}
                onChange={(e) => change(e.target.value)}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !valid || days === current}
                loading={state === 'saving'}
                id={shorter ? 'tracker-logs-shorten' : 'tracker-logs-save'}
              />
              <Button
                variant="secondary"
                disabled={busy || draft === '7'}
                onClick={() => change('7')}
                id="tracker-logs-default"
              />
            </div>
            <div
              id="tracker-logs-notice"
              role="status"
              className="flex flex-col gap-2"
            >
              <Typography color="secondary" id="tracker-logs-scope" />
              {state === 'failed' ? (
                <Typography
                  color="text-status-warning"
                  id="tracker-logs-error"
                />
              ) : state === 'saved' ? (
                <Typography
                  color="text-status-success"
                  id="tracker-logs-saved"
                  vars={{ days: String(current) }}
                />
              ) : !valid && !busy ? (
                <Typography
                  color="text-status-warning"
                  id="tracker-logs-invalid"
                />
              ) : shorter ? (
                <Typography
                  color="text-status-warning"
                  id="tracker-logs-warning"
                  vars={{ days: String(days) }}
                />
              ) : null}
            </div>
          </form>
          <div className="border-t border-background-60 pt-5">
            <ExportDiagnostics />
          </div>
          <DeepCapturePanel />
        </div>
      </SettingsPagePaneLayout>
    </SettingsPageLayout>
  );
}
