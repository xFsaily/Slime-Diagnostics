import { useLocalization } from '@fluent/react';
import { useEffect, useRef } from 'react';
import { diagnostic } from './diagnostic-log';
import { Typography } from '@/components/commons/Typography';
import {
  diagnoseRf,
  poseLabels,
  rfWeakMarginDb,
  type RfLink,
} from './rf-diagnosis';
import type { RfHistory } from './RfTestHistory';

type BoardSummary = RfHistory['plan']['boards'][number];

export function RfBoardQuality({
  board,
  showCount = false,
}: {
  board: BoardSummary;
  showCount?: boolean;
}) {
  const { l10n } = useLocalization();
  const { quality, rank } = board;
  const { label } = quality;
  const color =
    label === 'reference'
      ? 'bg-emerald-500/15 text-emerald-300'
      : label === 'suspect'
        ? 'bg-red-500/15 text-red-300'
        : ['unknown', 'pair-good', 'slight', 'pair-slight'].includes(label)
          ? 'bg-sky-500/15 text-sky-300'
          : 'bg-amber-500/15 text-amber-200';
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span
        className={`rounded px-1.5 py-0.5 font-semibold ${color}`}
        title={l10n.getString('diagnostics_rf-quality-help')}
      >
        {l10n.getString(
          'diagnostics_rf-quality-' + label,
          quality.count !== undefined ? { count: quality.count } : undefined
        )}
      </span>
      <span
        className={`tabular-nums ${label === 'reference' ? 'font-semibold text-background-10' : 'text-background-20'}`}
        title={l10n.getString('diagnostics_rf-ranking-help')}
      >
        {label === 'suspect' || label === 'weak'
          ? l10n.getString('diagnostics_rf-ranking-retest')
          : rank
            ? l10n.getString(
                label === 'reference'
                  ? rank.tied
                    ? 'diagnostics_rf-ranking-tied'
                    : 'diagnostics_rf-ranking'
                  : rank.tied
                    ? 'diagnostics_rf-ranking-provisional-tied'
                    : 'diagnostics_rf-ranking-provisional',
                {
                  position: rank.position,
                  total: rank.total,
                }
              )
            : l10n.getString('diagnostics_rf-ranking-pending')}
      </span>
      {showCount && (
        <span
          className="text-background-20"
          title={l10n.getString('diagnostics_rf-smart-basis')}
        >
          {l10n.getString('diagnostics_rf-quality-groups', {
            count: board.normal + board.retest + board.failed,
          })}
        </span>
      )}
    </span>
  );
}

export type RfDiagnosisSource = {
  requestId?: number;
  serialA: unknown;
  serialB: unknown;
  referenceB?: boolean;
  superseded?: boolean;
  history: Pick<RfHistory, 'network' | 'plan' | 'loading' | 'unavailable'>;
};

export function RfBoardDiagnosis({
  requestId,
  history,
  link,
  referenceB,
  superseded,
}: RfDiagnosisSource & { link?: RfLink }) {
  const { l10n } = useLocalization();
  function placement(step: number) {
    const pose = poseLabels(step);
    return `${l10n.getString(pose.orientation)} · ${l10n.getString(pose.gap)}`;
  }
  const pending = history.loading
    ? 'diagnostics_rf-diagnosis-loading'
    : superseded
      ? 'diagnostics_rf-diagnosis-newer'
      : !link
        ? 'diagnostics_rf-diagnosis-identity'
        : undefined;
  const info =
    !pending && link
      ? diagnoseRf(
          link,
          history.unavailable ? new Map() : history.network,
          referenceB
        )
      : undefined;

  const recorded = useRef<number>();
  useEffect(() => {
    if (!info || requestId === undefined || recorded.current === requestId)
      return;
    recorded.current = requestId;
    info.boards.forEach(({ id, signal }, index) => {
      const role = index === 0 ? 'A' : 'B';
      diagnostic('rf.diagnosis', {
        requestId,
        role,
        serial: id,
        grade: link?.grade,
        result: info.result,
        status: info.suspect === role ? 'suspect' : signal.status,
        ...(signal.status === 'weak'
          ? { step: signal.step, count: signal.count, total: signal.total }
          : {}),
      });
    });
    for (const device of [...info.third, ...info.weakThird]) {
      diagnostic('rf.diagnosis', {
        requestId,
        role: 'control',
        serial: device.id,
        status: 'failed' in device ? 'suspect' : 'weak',
      });
    }
  }, [info, requestId, link]);

  return (
    <section
      aria-label={l10n.getString('diagnostics_rf-diagnosis-title')}
      className="flex flex-col gap-2 rounded-lg bg-background-70 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Typography bold id="diagnostics_rf-diagnosis-title" />
        {referenceB && (
          <span className="text-xs text-sky-300">
            {l10n.getString('diagnostics_rf-diagnosis-reference-b')}
          </span>
        )}
      </div>
      {pending && <Typography color="secondary" id={pending} />}
      {info && (
        <>
          <div role="status" className="flex flex-col gap-1">
            <Typography
              bold
              color={
                info.suspect
                  ? 'text-red-300'
                  : info.result === 'stable'
                    ? 'text-status-success'
                    : info.result === 'slight'
                      ? 'text-sky-300'
                      : 'text-status-warning'
              }
              id={`diagnostics_rf-diagnosis-${info.result}`}
              vars={{
                role: info.suspect ?? (info.result === 'next' ? info.role : ''),
                id: info.result === 'next' ? info.id : (info.control ?? ''),
              }}
            />
            {/* The live guide owns the next action. Older reports can still
                explain the follow-up when opened without a guide. */}
            {requestId === undefined && info.suspect && (
              <Typography
                color="secondary"
                id={
                  referenceB && info.suspect === 'B'
                    ? 'diagnostics_rf-diagnosis-recheck-reference'
                    : 'diagnostics_rf-diagnosis-confirm'
                }
              />
            )}
            {requestId === undefined && info.followUp && (
              <Typography
                color="secondary"
                id="diagnostics_rf-diagnosis-follow-up"
                vars={info.followUp}
              />
            )}
            {requestId === undefined && info.signalNext && (
              <Typography
                color="secondary"
                id="diagnostics_rf-diagnosis-signal-next"
                vars={info.signalNext}
              />
            )}
            {requestId === undefined &&
              info.result === 'weak' &&
              !history.unavailable &&
              !info.signalNext &&
              info.boards.every(
                (board) =>
                  board.signal.status === 'unknown' && board.normal === 1
              ) && (
                <Typography
                  color="secondary"
                  id="diagnostics_rf-diagnosis-signal-start"
                />
              )}
            {info.third.map(({ id, failed }) => (
              <Typography
                key={id}
                bold
                color="text-red-300"
                id="diagnostics_rf-diagnosis-third"
                vars={{ id, count: failed }}
              />
            ))}
            {info.weakThird.map(({ id, step, count, total }) => (
              <Typography
                key={id}
                bold
                color="text-status-warning"
                id="diagnostics_rf-diagnosis-signal-third"
                vars={{ id, pose: placement(step), count, total }}
              />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {info.boards.map(
              ({ id, normal, failed, retest, signal }, index) => {
                const role = index === 0 ? 'A' : 'B';
                const suspect = info.suspect === role;
                const priority = info.result === 'reference' && role === 'A';
                const summary =
                  !history.unavailable &&
                  history.plan.boards.find((board) => board.id === id);
                return (
                  <div
                    key={id}
                    className="flex min-w-0 flex-col gap-1 rounded-md bg-background-80 p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="break-all font-mono text-sm font-semibold">
                        {role} · {id}
                      </span>
                      {summary && <RfBoardQuality board={summary} />}
                      {priority && (
                        <span className="text-xs font-semibold text-status-warning">
                          {l10n.getString(
                            'diagnostics_rf-diagnosis-board-priority'
                          )}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-background-20">
                      {l10n.getString('diagnostics_rf-diagnosis-counts', {
                        total: normal + failed + retest,
                        normal,
                        failed,
                        retest,
                      })}
                    </span>
                    {signal.status === 'weak' && !suspect && (
                      <span className="text-xs text-status-warning">
                        {l10n.getString(
                          'diagnostics_rf-diagnosis-signal-detail',
                          {
                            pose: placement(signal.step),
                            count: signal.count,
                            total: signal.total,
                            good: signal.good,
                            margin: rfWeakMarginDb,
                            min: signal.min.toFixed(1),
                            max: signal.max.toFixed(1),
                          }
                        )}
                      </span>
                    )}
                  </div>
                );
              }
            )}
          </div>
          {info.boards.some((board) => board.signal.status === 'weak') && (
            <Typography
              id="diagnostics_rf-diagnosis-signal-advice"
              color="secondary"
            />
          )}
          <span className="text-xs text-background-30">
            {l10n.getString(
              history.unavailable
                ? 'diagnostics_rf-diagnosis-offline'
                : 'diagnostics_rf-diagnosis-basis'
            )}
          </span>
        </>
      )}
    </section>
  );
}
