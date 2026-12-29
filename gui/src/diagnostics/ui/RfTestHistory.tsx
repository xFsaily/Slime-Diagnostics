import { useLocalization } from '@fluent/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DiagnosticMessage,
  type SmolRfHistoryEntryT,
  SmolRfHistoryRequestT,
  type SmolRfHistoryResponseT,
  SmolRfTestStage,
} from '@/diagnostics/generated/diagnostics_generated';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { useDiagnostics } from '@/diagnostics/provider';
import {
  evaluateGuidedResults,
  RfOverallBadge,
  GuidedRfReport,
  type GuidedRfResult,
} from './GuidedRfTest';
import {
  rfGuidePlan,
  rfLink,
  rfPairStatus,
  rfSignalState,
  reviewedNetwork,
  type RfReview,
} from './rf-diagnosis';
import { diagnostic } from './diagnostic-log';

const modeLabels: Partial<Record<string, string>> = {
  screening: 'diagnostics_rf-history-guided-three',
  guided: 'diagnostics_rf-history-guided',
  live: 'diagnostics_rf-history-live',
  quick: 'diagnostics_rf-start',
};

const stageLabels: Partial<Record<SmolRfTestStage, string>> = {
  [SmolRfTestStage.COMPLETE]: 'diagnostics_rf-history-complete',
  [SmolRfTestStage.STOPPED]: 'diagnostics_rf-stopped',
  [SmolRfTestStage.FAILED]: 'diagnostics_rf-failed',
};

// Keep the operator's decision local. Use the exact log ID, never a port,
// pair or request number, so a retest always needs its own confirmation.
const reviewPrefix = 'slime-diagnostics.rf.review.v1.';
function readReview(id: string): RfReview {
  try {
    const value = localStorage.getItem(reviewPrefix + id);
    if (value === 'accepted' || value === 'excluded') return value;
  } catch {
    // A blocked store must never silently turn a run into trusted evidence.
  }
  return 'pending';
}

function summarizeEntry(entry: SmolRfHistoryEntryT) {
  const placementCount =
    entry.mode === 'screening' ? 3 : entry.mode === 'guided' ? 6 : 0;
  const reviewable =
    placementCount > 0 && entry.stage === SmolRfTestStage.COMPLETE;
  const results: GuidedRfResult[] = entry.placements.flatMap(
    ({ step, aToB, bToA, aToBEmptyStreak, bToAEmptyStreak }) =>
      aToB && bToA
        ? [{ step, aToB, bToA, aToBEmptyStreak, bToAEmptyStreak }]
        : []
  );
  const assessment = reviewable
    ? evaluateGuidedResults(results, placementCount)
    : undefined;
  const link = assessment && rfLink(entry.serialA, entry.serialB, assessment);
  const review =
    link && typeof entry.logId === 'string' && entry.logId
      ? readReview(entry.logId)
      : undefined;
  return {
    entry,
    placementCount,
    reviewable,
    results,
    overall: assessment?.overall,
    signal: assessment && rfSignalState(assessment),
    link,
    review,
  };
}

export function useRfHistory(
  enabled: boolean,
  previous: { a: string; b: string },
  onRemoved: (logId: string) => void
) {
  const { isConnected, sendDiagnostic, useDiagnosticPacket } = useDiagnostics();
  const sendRef = useRef(sendDiagnostic);
  const pending = useRef<{ id: number; timer: number; removal?: string }>();
  const [entries, setEntries] = useState<SmolRfHistoryEntryT[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [reviewError, setReviewError] = useState<string>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(reviewPrefix))
        setRevision((v) => v + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [enabled]);

  const clearPending = useCallback(() => {
    if (pending.current) window.clearTimeout(pending.current.timer);
    pending.current = undefined;
  }, []);

  const request = useCallback(
    (removeLog?: string) => {
      if (!isConnected || pending.current) return;
      const [id] = crypto.getRandomValues(new Uint32Array(1));
      const timer = window.setTimeout(() => {
        diagnostic('rf.history', {
          action: removeLog ? 'remove' : 'load',
          status: 'timeout',
        });
        clearPending();
        setBusy(false);
        setError(
          removeLog
            ? 'diagnostics_rf-history-remove-error'
            : 'diagnostics_rf-history-load-error'
        );
      }, 8000);
      pending.current = { id, timer, removal: removeLog };
      setBusy(true);
      setError(undefined);
      sendRef.current(
        DiagnosticMessage.SmolRfHistoryRequest,
        new SmolRfHistoryRequestT(id, removeLog ?? null)
      );
    },
    [clearPending, isConnected]
  );

  useDiagnosticPacket<SmolRfHistoryResponseT>(
    DiagnosticMessage.SmolRfHistoryResponse,
    (response) => {
      const active = pending.current;
      if (active?.id !== response.requestId) return;
      clearPending();
      setBusy(false);
      if (active.removal || response.error)
        diagnostic('rf.history', {
          action: active.removal ? 'remove' : 'load',
          status: response.error ? 'error' : 'ok',
        });
      if (response.error) {
        setError(
          active.removal
            ? 'diagnostics_rf-history-remove-error'
            : 'diagnostics_rf-history-load-error'
        );
        return;
      }
      setEntries(response.entries);
      if (active.removal) {
        try {
          localStorage.removeItem(reviewPrefix + active.removal);
        } catch {
          // The server has already archived the log.
        }
        onRemoved(active.removal);
      }
    }
  );

  useEffect(() => {
    sendRef.current = sendDiagnostic;
  }, [sendDiagnostic]);

  useEffect(() => {
    if (enabled && isConnected) request();
    else {
      setBusy(false);
      setEntries(undefined);
      setError(undefined);
    }
    return clearPending;
  }, [clearPending, isConnected, request, enabled]);

  const rows = useMemo(
    () => (entries ?? []).map(summarizeEntry),
    [entries, revision]
  );
  const network = useMemo(() => reviewedNetwork(rows), [rows]);
  const plan = useMemo(
    () => rfGuidePlan(network, previous),
    [network, previous]
  );
  function review(id: string, decision: RfReview) {
    if (!rows.some((r) => r.entry.logId === id && r.review)) return;
    try {
      if (decision === 'pending') localStorage.removeItem(reviewPrefix + id);
      else localStorage.setItem(reviewPrefix + id, decision);
      setReviewError(undefined);
      setRevision((v) => v + 1);
      diagnostic('rf.history', { action: 'review', status: decision });
    } catch {
      setReviewError(id);
    }
  }
  return {
    rows,
    network,
    plan,
    busy,
    error,
    request,
    review,
    reviewError,
    isConnected,
    loading: !error && isConnected && (busy || !entries),
    unavailable: !isConnected || !!error,
  };
}

export type RfHistory = ReturnType<typeof useRfHistory>;
export type RfHistoryRow = RfHistory['rows'][number];

export function RfPairNotice({
  history,
  serialA,
  serialB,
  showHistory,
  checkingAgain = false,
  canStart = false,
}: {
  history: RfHistory;
  serialA?: string;
  serialB?: string;
  showHistory: (logId: string) => void;
  checkingAgain?: boolean;
  canStart?: boolean;
}) {
  const { l10n } = useLocalization();
  if (history.loading || history.unavailable) return null;
  const pair = rfPairStatus(history.rows, serialA, serialB);
  if (!pair) return null;
  const { status, row } = pair;
  const { logId, mode, startedAt } = row?.entry ?? {};
  const message =
    status === 'accepted' && checkingAgain
      ? 'counted'
      : status === 'needed' && !canStart
        ? 'needed-short'
        : status;
  const colors = {
    accepted: 'bg-emerald-500/10 text-emerald-300',
    pending: 'bg-amber-500/10 text-amber-200',
    needed: 'bg-background-80 text-background-10',
  };
  const when = typeof startedAt === 'string' ? new Date(startedAt) : null;
  const modeLabel = typeof mode === 'string' && modeLabels[mode];

  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 text-sm ${colors[status]}`}
    >
      <strong>{l10n.getString('diagnostics_rf-pair-record-' + message)}</strong>
      {when && Number.isFinite(when.getTime()) && (
        <time
          className="text-xs text-background-20"
          dateTime={when.toISOString()}
        >
          {when.toLocaleString(undefined, {
            dateStyle: 'short',
            timeStyle: 'medium',
          })}
        </time>
      )}
      {modeLabel && (
        <span className="text-xs text-background-20">
          {l10n.getString(modeLabel)}
        </span>
      )}
      {typeof logId === 'string' && logId && (
        <button
          type="button"
          className="ml-auto shrink-0 text-background-10 underline underline-offset-2"
          onClick={() => showHistory(logId)}
        >
          {l10n.getString('diagnostics_rf-pair-record-view')}
        </button>
      )}
    </div>
  );
}

export function RfReviewControls({
  history,
  row,
  compact = false,
}: {
  history: RfHistory;
  row: RfHistoryRow;
  compact?: boolean;
}) {
  const { l10n } = useLocalization();
  const { review, entry } = row;
  const id = entry.logId;
  if (!review || typeof id !== 'string') return null;
  return (
    <div
      className={
        compact
          ? 'flex flex-col gap-1'
          : 'rounded-lg bg-background-80 p-3 flex flex-col gap-2'
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          role="status"
          className={`text-sm font-semibold ${review === 'accepted' ? 'text-emerald-300' : review === 'pending' ? 'text-amber-200' : 'text-background-30'}`}
        >
          {l10n.getString('diagnostics_rf-review-' + review)}
        </span>
        {(['accepted', 'excluded'] as const)
          .filter((value) => value !== review)
          .map((value) => (
            <button
              key={value}
              type="button"
              disabled={history.busy || history.unavailable}
              className={`rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${value === 'accepted' && review === 'pending' ? 'bg-accent-background-30 hover:bg-accent-background-20' : 'bg-background-60 hover:bg-background-50'}`}
              onClick={() => history.review(id, value)}
            >
              {l10n.getString('diagnostics_rf-review-mark-' + value)}
            </button>
          ))}
        {review !== 'pending' && (
          <button
            type="button"
            disabled={history.busy || history.unavailable}
            className="px-1 text-sm text-background-20 hover:underline"
            onClick={() => history.review(id, 'pending')}
          >
            {l10n.getString('diagnostics_rf-review-reset')}
          </button>
        )}
      </div>
      {!compact && (
        <span className="text-sm text-background-20">
          {l10n.getString('diagnostics_rf-review-help')}
        </span>
      )}
      {history.reviewError === id && (
        <span role="alert" className="text-sm text-red-300">
          {l10n.getString('diagnostics_rf-review-error')}
        </span>
      )}
    </div>
  );
}

export function RfTestHistory({
  history,
  detailsRef,
}: {
  history: RfHistory;
  detailsRef?: React.Ref<HTMLDetailsElement>;
}) {
  const { l10n } = useLocalization();
  const { rows, network, busy, error, request, isConnected } = history;
  const [expanded, setExpanded] = useState<string>();

  const dateFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
  const missingSerial = l10n.getString('diagnostics_rf-history-unknown-serial');

  return (
    <details
      ref={detailsRef}
      open={!!error}
      className="rounded-lg bg-background-70 px-3 py-2.5"
    >
      <summary className="cursor-pointer text-standard-bold">
        {l10n.getString('diagnostics_rf-history-title')}
        {rows.length > 0 && (
          <span className="ml-2 text-sm font-medium text-background-20">
            {rows.length}
          </span>
        )}
      </summary>
      <div className="mt-3 flex flex-col gap-2">
        {!error && (
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-background-20">
              {l10n.getString('diagnostics_rf-review-help')}
            </p>
            <Button
              variant="quaternary"
              className="shrink-0"
              disabled={!isConnected || busy}
              onClick={() => request()}
              id="diagnostics_rf-history-refresh"
            />
          </div>
        )}
        {error && (
          <div className="flex flex-wrap items-center gap-2" role="status">
            <Typography color="text-status-warning" id={error} />
            <Button
              variant="quaternary"
              disabled={!isConnected || busy}
              onClick={() => request()}
              id="diagnostics_rf-history-refresh"
            />
          </div>
        )}
        {!error && !rows.length && (
          <Typography
            color="secondary"
            id={
              history.loading
                ? 'diagnostics_rf-history-loading'
                : 'diagnostics_rf-history-empty'
            }
          />
        )}
        {rows.length > 0 && (
          <ul className="flex flex-col gap-1">
            {rows.map((row) => {
              const {
                entry,
                placementCount,
                reviewable,
                results,
                overall,
                link,
              } = row;
              if (typeof entry.logId !== 'string') return null;
              const logId = entry.logId;
              const when =
                typeof entry.startedAt === 'string'
                  ? new Date(entry.startedAt)
                  : null;
              const mode =
                typeof entry.mode === 'string'
                  ? modeLabels[entry.mode]
                  : undefined;
              const stage = stageLabels[entry.stage];
              const showing = expanded === logId;
              return (
                <li
                  key={logId}
                  data-rf-log={logId}
                  tabIndex={-1}
                  className="flex flex-col gap-3 rounded-md bg-background-80 p-3 focus:ring-2 focus:ring-accent-background-20"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 sm:items-center">
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-background-30">
                        {when && Number.isFinite(when.getTime()) && (
                          <time dateTime={when.toISOString()}>
                            {dateFormat.format(when)}
                          </time>
                        )}
                        {mode && <span>{l10n.getString(mode)}</span>}
                        {stage && <span>{l10n.getString(stage)}</span>}
                        {overall && row.signal && (
                          <span className="flex flex-wrap items-center gap-1.5">
                            {l10n.getString(
                              'diagnostics_rf-evaluation-overall'
                            )}
                            <RfOverallBadge
                              grade={overall}
                              signal={row.signal}
                            />
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        {[entry.serialA, entry.serialB].map((serial, index) => (
                          <span key={index} className="min-w-0 break-all">
                            <span className="text-background-30">
                              {index === 0 ? 'A ' : 'B '}
                            </span>
                            <span className="font-mono">
                              {typeof serial === 'string' && serial
                                ? serial
                                : missingSerial}
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {reviewable && results.length > 0 && (
                        <Button
                          variant="secondary"
                          aria-expanded={showing}
                          onClick={() =>
                            setExpanded((current) =>
                              current === logId ? undefined : logId
                            )
                          }
                          id={
                            showing
                              ? 'diagnostics_rf-history-hide-results'
                              : 'diagnostics_rf-history-show-results'
                          }
                        />
                      )}
                      <Button
                        variant="secondary"
                        disabled={!isConnected || busy}
                        onClick={() => request(logId)}
                        id="diagnostics_rf-history-remove"
                      />
                    </div>
                  </div>
                  <RfReviewControls row={row} history={history} compact />
                  {reviewable && !row.review && (
                    <Typography
                      color="secondary"
                      id="diagnostics_rf-review-invalid"
                    />
                  )}
                  {reviewable && results.length === 0 && (
                    <Typography
                      color="secondary"
                      id="diagnostics_rf-history-no-placements"
                    />
                  )}
                  {showing && reviewable && results.length > 0 && (
                    <div className="min-w-0 rounded-lg bg-background-80 p-3">
                      <div className="flex flex-col gap-3">
                        <GuidedRfReport
                          results={results}
                          count={placementCount}
                          diagnosis={
                            row.review === 'accepted'
                              ? {
                                  history,
                                  serialA: entry.serialA,
                                  serialB: entry.serialB,
                                  superseded:
                                    !!link &&
                                    network.get(link.a)?.get(link.b) !== link,
                                }
                              : undefined
                          }
                        />
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
