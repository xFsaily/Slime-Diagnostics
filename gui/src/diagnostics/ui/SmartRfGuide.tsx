import { useLocalization } from '@fluent/react';
import {
  rfBoardLabel,
  rfGuidePorts,
  rfNeedsSix,
  rfSerial,
  type resolveRfRun,
} from './rf-diagnosis';
import { RfBoardQuality } from './RfBoardDiagnosis';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import {
  RfPairNotice,
  RfReviewControls,
  type RfHistory,
  type RfHistoryRow,
} from './RfTestHistory';
import type { RfTestBoard } from './DualBoardRfTest';

type GuideProps = {
  history: RfHistory;
  next: RfHistory['plan']['next'];
  swap: ReturnType<typeof resolveRfRun>['swap'];
  selectSwap: (usePair: boolean) => void;
  canRecommend: boolean;
  answer?: 'more' | 'only';
  selectAnswer: (answer: 'more' | 'only') => void;
  chooseSix: () => void;
  previous: { a: string; b: string };
  boards: RfTestBoard[];
  detected: RfTestBoard[];
  readingPort?: string;
  consoleState?: (port: string) => string | undefined;
  showHistory: (logId?: string) => void;
};

export function RfRunReview({
  row,
  smart,
  next,
  ready,
  onContinue,
  onRetry,
  ...guide
}: GuideProps & {
  row?: RfHistoryRow;
  smart: boolean;
  ready: boolean;
  onContinue: () => void;
  onRetry: () => void;
}) {
  const { history } = guide;
  if (history.loading)
    return <Typography color="secondary" id="diagnostics_rf-history-loading" />;
  if (!row || history.unavailable)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Typography
          color="text-status-warning"
          id="diagnostics_rf-review-unsaved"
        />
        <Button
          variant="secondary"
          disabled={!history.isConnected || history.busy}
          onClick={() => history.request()}
          id="diagnostics_rf-history-refresh"
        />
      </div>
    );
  if (!row.review)
    return <Typography color="secondary" id="diagnostics_rf-review-invalid" />;
  if (!smart)
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <RfReviewControls row={row} history={history} compact />
        {row.review === 'pending' && (
          <Typography color="secondary" id="diagnostics_rf-review-short" />
        )}
      </div>
    );
  return (
    <>
      <RfReviewControls row={row} history={history} />
      {row.review === 'accepted' && (
        <>
          <SmartRfGuide {...guide} compact next={next} />
          {guide.canRecommend && (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                disabled={!ready}
                onClick={onContinue}
                id="diagnostics_rf-continue"
              />
              {!ready && (
                <Typography
                  color="secondary"
                  id={
                    guide.boards.some(
                      (board) => board.port === guide.readingPort
                    )
                      ? 'diagnostics_rf-ports-reading'
                      : 'diagnostics_rf-continue-wait'
                  }
                />
              )}
            </div>
          )}
        </>
      )}
      {row.review === 'excluded' && (
        <Button
          className="self-start"
          variant="secondary"
          onClick={onRetry}
          id="diagnostics_rf-review-retry"
        />
      )}
    </>
  );
}

function NextBoard({
  index,
  slot,
  pending,
  keep,
  plan,
  label,
  readingPort,
  consoleState,
  adding,
}: {
  index: number;
  slot: ReturnType<typeof rfGuidePorts<RfTestBoard>>[number];
  pending: boolean;
  keep: boolean;
  plan: RfHistory['plan'];
  label: (id: string) => string;
  readingPort?: string;
  consoleState: GuideProps['consoleState'];
  adding: boolean;
}) {
  const { l10n } = useLocalization();
  const { current, matched, id } = slot;
  const port = current?.port;
  const serial = rfSerial(current?.serial);
  const activity = port && consoleState?.(port);
  const reading = !!port && port === readingPort;
  const replace = !pending && !matched;
  const target = replace ? id : serial;
  const summary = plan.boards.find((board) => board.id === target);
  const status = reading
    ? 'reading'
    : !port
      ? 'empty'
      : pending
        ? 'present'
        : replace
          ? 'replace'
          : keep
            ? 'keep'
            : 'matched';
  const portLabel = port && (
    <span
      className="font-mono font-semibold [overflow-wrap:anywhere]"
      title={serial}
    >
      {port} · {label(serial)}
    </span>
  );
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-md bg-background-80 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-sm font-semibold">
        <span>
          {l10n.getString(
            index === 0 ? 'diagnostics_rf-board-a' : 'diagnostics_rf-board-b'
          )}
        </span>
        <span
          className={
            reading || replace
              ? 'text-amber-200'
              : pending
                ? 'text-sky-300'
                : 'text-emerald-300'
          }
        >
          {l10n.getString('diagnostics_rf-ports-' + status)}
        </span>
      </div>
      {replace ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          {port && (
            <span className="text-background-20">
              {l10n.getString('diagnostics_rf-unplug')} {portLabel}
            </span>
          )}
          {port && (
            <span aria-hidden="true" className="text-background-20">
              →
            </span>
          )}
          <strong
            className="text-amber-200 [overflow-wrap:anywhere]"
            title={id}
          >
            {id
              ? l10n.getString('diagnostics_rf-plug-target', {
                  id:
                    label(id) === id
                      ? id
                      : l10n.getString('diagnostics_rf-ports-suffix', {
                          suffix: label(id),
                        }),
                })
              : l10n.getString(
                  adding
                    ? 'diagnostics_rf-plug-new'
                    : 'diagnostics_rf-plug-other'
                )}
          </strong>
        </div>
      ) : (
        <div className="text-base text-background-10">{portLabel ?? '—'}</div>
      )}
      {activity && ['open', 'opening', 'suspended'].includes(activity) && (
        <span className="text-xs text-sky-300">
          {port} · {l10n.getString('multi_serial-title')} ·{' '}
          {l10n.getString('multi_serial-' + activity)}
        </span>
      )}
      {summary ? (
        <RfBoardQuality board={summary} showCount />
      ) : (
        target && (
          <span className="text-xs text-background-20">
            {l10n.getString('diagnostics_rf-quality-empty')}
          </span>
        )
      )}
    </div>
  );
}

export function SmartRfGuide({
  history,
  swap,
  selectSwap,
  answer,
  selectAnswer,
  chooseSix,
  boards,
  previous,
  detected,
  readingPort,
  consoleState,
  showHistory,
  compact = false,
  next,
}: GuideProps & { compact?: boolean }) {
  const { l10n } = useLocalization();
  const { plan } = history;
  const { pairs } = plan;
  const pending = history.rows.filter((row) => row.review === 'pending').length;
  if (history.loading || history.unavailable) {
    return (
      <div className="flex items-center gap-3 text-sm" role="status">
        {l10n.getString(
          history.loading
            ? 'diagnostics_rf-diagnosis-loading'
            : 'diagnostics_rf-history-load-error'
        )}
        {history.unavailable && (
          <button
            type="button"
            className="underline"
            disabled={!history.isConnected}
            onClick={() => history.request()}
          >
            {l10n.getString('diagnostics_rf-history-refresh')}
          </button>
        )}
      </div>
    );
  }
  const asking = next.reason === 'ask';
  const adding = next.reason === 'add';
  const choosing = !!swap && swap.usePair === undefined;
  const optional = plan.options && plan.options.only.reason !== 'repeat';
  const manualOnly = rfNeedsSix(next) && next.count === 3;
  const slots = rfGuidePorts(
    choosing ? swap.pair : asking ? { ...next, ...previous } : next,
    previous,
    boards
  );
  const others = detected.filter(
    (board) => !slots.some((slot) => slot.current === board)
  );
  const ids = [
    ...plan.boards.map((b) => b.id),
    ...detected.map((b) => rfSerial(b.serial)),
  ];
  const label = (id: string) => rfBoardLabel(id, ids);
  const partner =
    adding || next.reason === 'new'
      ? plan.boards.find(({ id }) => id === next.a || id === next.b)
      : undefined;

  function purpose() {
    const text = (reason: string) =>
      l10n.getString('diagnostics_rf-smart-' + reason, {
        other: label(next.verifyLoss ?? next.other ?? ''),
      });
    if (next.reason === 'done') {
      if (plan.needsControl) return text('limited');
      if (!plan.hasReference) return text('no-reference');
    }
    if (next.extraPose) return text('extra-pose');
    if (next.verifyLoss) return text('verify-loss');
    if (next.reason === 'control' || next.reason === 'verify') {
      const targets = plan.boards.filter(
        (b) => b.id === next.a || b.id === next.b
      );
      for (const issue of ['loss', 'weak']) {
        const affected = targets.filter(({ quality: { label } }) =>
          issue === 'loss'
            ? label === 'loss' || label === 'pair-loss'
            : label === 'recheck' || label === 'pair-weak'
        );
        if (affected.length !== 1) continue;
        const [board] = affected;
        return l10n.getString('diagnostics_rf-purpose-' + issue, {
          id: label(board.id),
          count: board.quality.count ?? 1,
          partner: label((board.id === next.a ? next.b : next.a) ?? ''),
        });
      }
    }
    if (adding && slots.every((slot) => slot.matched)) return text('added');
    if (
      next.reason === 'third' &&
      !boards.some((b) => rfSerial(b.serial) === next.other)
    )
      return text('third-ready');
    return text(next.reason);
  }
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg bg-background-70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {compact && (
          <strong>{l10n.getString('diagnostics_rf-next-title')}</strong>
        )}
        <span
          className={compact ? 'text-xs text-background-20' : 'font-semibold'}
        >
          {l10n.getString('diagnostics_rf-smart-summary', {
            pairs,
            boards: plan.boards.length,
          })}
        </span>
        {swap && !choosing && (
          <Button
            variant="secondary"
            onClick={() => selectSwap(!swap.usePair)}
            id={
              swap.usePair
                ? 'diagnostics_rf-smart-resume'
                : 'diagnostics_rf-swap-use'
            }
          />
        )}
        {optional && !swap && (
          <Button
            variant="secondary"
            onClick={() => selectAnswer(adding ? 'only' : 'more')}
            id={
              adding
                ? 'diagnostics_rf-smart-resume'
                : 'diagnostics_rf-smart-insert'
            }
          />
        )}
        {pending > 0 && (
          <button
            type="button"
            className="text-sm text-amber-200 hover:underline"
            onClick={() => showHistory()}
          >
            {l10n.getString('diagnostics_rf-smart-pending', { count: pending })}
          </button>
        )}
      </div>
      {!pairs && pending > 0 && (
        <p className="text-sm text-amber-200">
          {l10n.getString('diagnostics_rf-smart-review-first')}
        </p>
      )}
      <div className="flex flex-col gap-2" aria-live="polite">
        {plan.options && !optional && !choosing && !swap?.usePair && (
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm">
              {l10n.getString('diagnostics_rf-smart-question')}
            </strong>
            {(['more', 'only'] as const).map((option) => (
              <Button
                key={option}
                variant={
                  (answer ?? 'more') === option ? 'primary' : 'secondary'
                }
                aria-pressed={answer === option}
                onClick={() => selectAnswer(option)}
                id={'diagnostics_rf-smart-' + option}
              />
            ))}
          </div>
        )}
        {choosing ? (
          <div className="flex flex-col gap-2 rounded-md bg-sky-500/10 p-3 text-sm">
            <strong className="text-sky-300 [overflow-wrap:anywhere]">
              {l10n.getString(
                swap.fresh.length
                  ? 'diagnostics_rf-swap-new'
                  : 'diagnostics_rf-swap-known',
                {
                  id: (swap.fresh.length ? swap.fresh : swap.inserted)
                    .map(label)
                    .join(' / '),
                }
              )}
            </strong>
            {next.a && next.b && (
              <span className="text-background-20 [overflow-wrap:anywhere]">
                {l10n.getString('diagnostics_rf-swap-original', {
                  a: label(next.a),
                  b: label(next.b),
                })}
              </span>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                onClick={() => selectSwap(true)}
                id={
                  swap.fresh.length
                    ? 'diagnostics_rf-swap-accept-new'
                    : 'diagnostics_rf-swap-use'
                }
              />
              <Button
                variant="secondary"
                onClick={() => selectSwap(false)}
                id="diagnostics_rf-swap-decline"
              />
            </div>
          </div>
        ) : (
          <p className="text-sm text-background-10 [overflow-wrap:anywhere]">
            {!asking && next.reason !== 'done' && (
              <strong className="mr-2 text-background-20">
                {l10n.getString('diagnostics_rf-purpose')}
              </strong>
            )}
            {purpose()}
          </p>
        )}
        {!choosing && partner?.caution && (
          <p className="text-sm text-amber-200">
            {l10n.getString('diagnostics_rf-smart-caution', {
              id: label(partner.id),
            })}
          </p>
        )}
        {(choosing || next.reason !== 'done') && (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {slots.map((slot, index) => (
                <NextBoard
                  key={index}
                  index={index}
                  slot={slot}
                  pending={asking || choosing}
                  keep={
                    next.reason !== 'repeat' &&
                    next.reason !== 'first' &&
                    slot.id === (index ? previous.b : previous.a)
                  }
                  plan={plan}
                  label={label}
                  readingPort={readingPort}
                  consoleState={consoleState}
                  adding={adding}
                />
              ))}
            </div>
            <RfPairNotice
              history={history}
              serialA={slots[0].current?.serial}
              serialB={slots[1].current?.serial}
              showHistory={showHistory}
              checkingAgain
            />
            {others.map((board) => (
              <span
                key={board.port}
                className="break-all text-xs text-background-20"
              >
                {l10n.getString('diagnostics_rf-ports-other')} · {board.port}{' '}
                {board.serial} ·{' '}
                {l10n.getString(
                  boards.includes(board)
                    ? 'diagnostics_rf-ports-unused'
                    : board.testFirmware === false
                      ? 'diagnostics_rf-ports-firmware'
                      : 'diagnostics_rf-ports-identity'
                )}
              </span>
            ))}
            {!choosing && !asking && !manualOnly && (
              <p className="text-sm text-background-20">
                {l10n.getString(
                  compact
                    ? 'diagnostics_rf-next-steps'
                    : 'diagnostics_rf-smart-steps',
                  {
                    count: next.count,
                    seconds: next.count * 8,
                  }
                )}
              </p>
            )}
            {!choosing &&
              (manualOnly ||
                (next.reason === 'repeat' && next.count === 3)) && (
                <button
                  type="button"
                  className="self-start text-sm text-background-20 hover:underline"
                  onClick={chooseSix}
                >
                  {l10n.getString('diagnostics_rf-smart-manual-six')}
                </button>
              )}
          </>
        )}
      </div>
      {!!pairs && !compact && (
        <div className="flex flex-col gap-1 border-t border-background-50 pt-2">
          <div className="grid max-h-52 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
            {plan.boards.map((board) => (
              <div
                key={board.id}
                className="flex min-w-0 flex-col gap-1 rounded bg-background-80 px-2.5 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="break-all font-mono text-sm">
                    {board.id}
                  </span>
                  <RfBoardQuality board={board} />
                </div>
                <span className="text-xs text-background-30">
                  {l10n.getString('diagnostics_rf-diagnosis-counts', {
                    total: board.normal + board.retest + board.failed,
                    normal: board.normal,
                    retest: board.retest,
                    failed: board.failed,
                  })}
                </span>
              </div>
            ))}
          </div>
          <span className="text-xs text-background-30">
            {l10n.getString('diagnostics_rf-smart-basis')}
          </span>
        </div>
      )}
    </div>
  );
}
