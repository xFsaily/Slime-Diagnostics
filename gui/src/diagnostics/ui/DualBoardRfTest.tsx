import { useLocalization } from '@fluent/react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DiagnosticMessage,
  type SmolRfTestDirectionT,
  SmolRfTestError,
  SmolRfTestRequestT,
  SmolRfTestResponseT,
  SmolRfTestStage,
  SmolRfTestStopRequestT,
} from '@/diagnostics/generated/diagnostics_generated';
import { BaseModal } from '@/components/commons/BaseModal';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { useDiagnostics } from '@/diagnostics/provider';
import { log } from '@/utils/logging';
import { diagnostic } from './diagnostic-log';
import { TestDebugBoundary } from './TestDebugBoundary';
import {
  GuidedRfTest,
  type GuidedRfResult,
  type GuidedRfSample,
} from './GuidedRfTest';
import { RfPairNotice, RfTestHistory, useRfHistory } from './RfTestHistory';
import { SmartRfGuide, RfRunReview } from './SmartRfGuide';
import { RfBoardQuality } from './RfBoardDiagnosis';
import {
  resolveRfRun,
  rfManualPorts,
  rfManualPortStatus,
  rfNeedsSix,
  rfSerial,
  type RfSwapDecision,
} from './rf-diagnosis';
import {
  RfLiveResults,
  rfHistoryMs,
  type RfLiveSample,
  type RfSignalPoint,
} from './RfLiveResults';

export type RfTestBoard = {
  port: string;
  serial?: string;
  testFirmware?: boolean;
};

const stageLabel = {
  [SmolRfTestStage.CHECKING]: 'diagnostics_rf-checking',
  [SmolRfTestStage.A_TO_B]: 'diagnostics_rf-running-a-to-b',
  [SmolRfTestStage.B_TO_A]: 'diagnostics_rf-running-b-to-a',
  [SmolRfTestStage.COMPLETE]: 'diagnostics_rf-complete',
  [SmolRfTestStage.STOPPED]: 'diagnostics_rf-stopped',
  [SmolRfTestStage.FAILED]: 'diagnostics_rf-failed',
  [SmolRfTestStage.LIVE]: 'diagnostics_rf-live-running',
  [SmolRfTestStage.GUIDE_PREPARE]: 'diagnostics_rf-guide-prepare',
  [SmolRfTestStage.GUIDE_MEASURE]: 'diagnostics_rf-guide-measure',
  [SmolRfTestStage.GUIDE_STEP_COMPLETE]: 'diagnostics_rf-guide-measure',
} as const;

const errorLabel: Partial<Record<SmolRfTestError, string>> = {
  [SmolRfTestError.INVALID_SELECTION]: 'diagnostics_rf-select-two',
  [SmolRfTestError.BUSY]: 'diagnostics_rf-busy',
  [SmolRfTestError.DEVICE_MISSING]: 'diagnostics_rf-device-missing',
  [SmolRfTestError.PORT_BUSY]: 'diagnostics_rf-port-busy',
  [SmolRfTestError.FIRMWARE]: 'diagnostics_rf-firmware-error',
  [SmolRfTestError.RADIO_SETTINGS]: 'diagnostics_rf-radio-settings',
  [SmolRfTestError.TIMEOUT]: 'diagnostics_rf-timeout',
  [SmolRfTestError.DISCONNECTED]: 'diagnostics_rf-disconnected',
  [SmolRfTestError.LIVE_FIRMWARE]: 'diagnostics_rf-live-firmware',
  [SmolRfTestError.RADIO_INIT]: 'diagnostics_rf-radio-init',
  [SmolRfTestError.SELFTEST]: 'diagnostics_rf-selftest-failed',
  [SmolRfTestError.RX_OVERFLOW]: 'diagnostics_rf-rx-overflow',
  [SmolRfTestError.ACK_MISMATCH]: 'diagnostics_rf-ack-mismatch',
};

const boardKey = ({ port, serial }: RfTestBoard) => `${port}|${serial ?? ''}`;
const modes = ['screening', 'guided', 'smart', 'live', 'quick'] as const;
type RfMode = Exclude<(typeof modes)[number], 'smart'>;

function placementCount(mode?: RfMode) {
  if (mode === 'screening') return 3;
  if (mode === 'guided') return 6;
  return 0;
}

interface RunDisplay {
  boardA: RfTestBoard;
  boardB: RfTestBoard;
  referenceB: boolean;
  response: SmolRfTestResponseT;
  mode: RfMode;
  sample?: RfLiveSample;
  signalHistory: RfSignalPoint[];
  guideStep: number;
  guideDeadline?: number;
  guideResults: GuidedRfResult[];
  guideSampleAToB?: GuidedRfSample;
  guideSampleBToA?: GuidedRfSample;
}

function updateGuidedSample(
  previous: GuidedRfSample | undefined,
  sample: SmolRfTestDirectionT | null
) {
  if (!sample) return previous;
  const emptyStreak =
    sample.sent > 0 && sample.received === 0
      ? (previous?.emptyStreak ?? 0) + 1
      : 0;
  return {
    sample,
    emptyStreak,
    longestEmptyStreak: Math.max(
      previous?.longestEmptyStreak ?? 0,
      emptyStreak
    ),
  };
}

const liveTimeoutMs = 10000;

export function DualBoardRfTest({
  boards: detected,
  readingPort,
  consoleState,
  onOpenChange,
}: {
  boards: RfTestBoard[];
  readingPort?: string;
  consoleState?: (port: string) => string | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const { l10n } = useLocalization();
  const { isConnected, sendDiagnostic, useDiagnosticPacket } = useDiagnostics();
  const sendRef = useRef(sendDiagnostic);
  const pending = useRef<{
    id: number;
    timeout: number;
    mode: RfMode;
  } | null>(null);
  const [isOpen, setOpen] = useState(false);
  const modal = useRef<HTMLDivElement | null>(null);
  const modeGroup = useId();
  const [choice, setMode] = useState<(typeof modes)[number]>('screening');
  const smart = choice === 'smart';
  const simple = choice === 'screening';
  const [suggestFirstPair, setSuggestFirstPair] = useState(false);
  const historyDetails = useRef<HTMLDetailsElement>(null);
  const [selection, setSelection] = useState({ a: '', b: '' });
  const [swapDecision, setSwapDecision] = useState<RfSwapDecision>();
  const [boardChoice, setBoardChoice] = useState<{
    key: string;
    answer: 'more' | 'only';
  }>();
  const [referenceKey, setReferenceKey] = useState('');
  const [display, setDisplay] = useState<RunDisplay | null>(null);
  const [stopping, setStopping] = useState(false);

  const response = display?.response;
  const stage = response?.stage;
  const guideCount = placementCount(display?.mode);
  const guideRunning =
    stage === SmolRfTestStage.GUIDE_PREPARE ||
    stage === SmolRfTestStage.GUIDE_MEASURE ||
    stage === SmolRfTestStage.GUIDE_STEP_COMPLETE;
  const running =
    stage === SmolRfTestStage.CHECKING ||
    stage === SmolRfTestStage.A_TO_B ||
    stage === SmolRfTestStage.B_TO_A ||
    stage === SmolRfTestStage.LIVE ||
    guideRunning;
  const completed = stage === SmolRfTestStage.COMPLETE;
  const manualResult = completed && !smart && guideCount > 0;
  const manual = useMemo(
    () => rfManualPorts(detected, selection),
    [detected, selection]
  );
  const { boards, conflicts, candidates, slotKey } = manual;
  const history = useRfHistory(isOpen && !running, selection, (logId) => {
    if (display && logId.includes(`Z-${display.response.requestId}-`))
      setDisplay(null);
  });
  const { plan } = history;
  // The result stays bound to the finished request, even when a new board
  // appears on the same COM port before the operator confirms the run.
  const savedRow =
    stage === SmolRfTestStage.COMPLETE && display
      ? history.rows.find(
          ({ entry }) =>
            typeof entry.logId === 'string' &&
            entry.logId.includes(`Z-${display.response.requestId}-`) &&
            entry.portA === display.boardA.port &&
            entry.portB === display.boardB.port &&
            entry.mode === display.mode &&
            entry.stage === SmolRfTestStage.COMPLETE
        )
      : undefined;
  const saved = savedRow?.entry;
  const accepted = savedRow?.review === 'accepted' ? savedRow.link : undefined;
  const answer =
    plan.options && boardChoice?.key === plan.options.key
      ? boardChoice.answer
      : undefined;
  // Only smart mode should steer the operator toward a suggested pair.
  const useGuide = smart && (suggestFirstPair || !!accepted);
  const { next: ordered, swap } = resolveRfRun(
    plan,
    accepted ?? selection,
    candidates.map((b) => rfSerial(b.serial)),
    answer,
    swapDecision
  );
  // A choice applies to this insertion only. Unplugging, undoing acceptance,
  // changing the plan or starting another run invalidates it.
  useEffect(() => {
    if (swapDecision && (!useGuide || swap?.key !== swapDecision.key))
      setSwapDecision(undefined);
  }, [swapDecision, swap?.key, useGuide]);
  // Only the manual six-placement selector can choose the longer run.
  const mode: RfMode = smart ? 'screening' : choice;
  const next: typeof ordered = { ...ordered, count: mode === 'guided' ? 6 : 3 };
  const manualOnly = rfNeedsSix(next) && mode !== 'guided';
  const canRecommend =
    next.reason !== 'done' &&
    next.reason !== 'ask' &&
    !manualOnly &&
    (!swap || swap.usePair !== undefined);
  // A missing recommendation must stay missing. Never silently substitute a
  // different device just because two USB ports happen to be available.
  const recommended = (serial?: string) =>
    candidates.find((board) => rfSerial(board.serial) === serial);
  const boardA = useGuide ? recommended(next.a) : manual.a;
  const boardB = useGuide ? recommended(next.b) : manual.b;
  const portStatus = (board?: RfTestBoard) =>
    rfManualPortStatus(
      board,
      candidates,
      readingPort,
      board && consoleState?.(board.port)
    );
  const readingSelectedBoard =
    !!readingPort &&
    (readingPort === boardA?.port || readingPort === boardB?.port);
  const keyA = boardA && slotKey(boardA);
  const keyB = boardB && slotKey(boardB);
  const rememberPair =
    !display ||
    (manualResult &&
      !!boardA &&
      candidates.includes(boardA) &&
      !!boardB &&
      candidates.includes(boardB));
  useEffect(() => {
    if (!isOpen || !rememberPair || useGuide || !keyA || !keyB) return;
    if (selection.a !== keyA || selection.b !== keyB)
      setSelection({ a: keyA, b: keyB });
  }, [isOpen, rememberPair, useGuide, keyA, keyB, selection]);
  const referenceB =
    placementCount(mode) > 0 && !!boardB && boardKey(boardB) === referenceKey;
  function showHistory(logId?: string) {
    const target = historyDetails.current;
    if (!target) return;
    target.open = true;
    if (logId) {
      const item = Array.from(
        target.querySelectorAll<HTMLElement>('[data-rf-log]')
      ).find((element) => element.dataset.rfLog === logId);
      if (item) {
        item.focus({ preventScroll: true });
        item.scrollIntoView({ block: 'center' });
        return;
      }
    }
    target.scrollIntoView({ block: 'start' });
  }
  function chooseMode(value: (typeof modes)[number]) {
    setSuggestFirstPair(false);
    setSwapDecision(undefined);
    setBoardChoice(undefined);
    setMode(value);
    setReferenceKey('');
    setDisplay(null);
  }
  function endPending() {
    if (pending.current) window.clearTimeout(pending.current.timeout);
    pending.current = null;
    setStopping(false);
  }

  function showFailure(reason: SmolRfTestError) {
    const id = pending.current?.id;
    if (id === undefined) return;
    diagnostic('rf.interrupted', {
      requestId: id,
      error: SmolRfTestError[reason],
    });
    endPending();
    setDisplay(
      (current) =>
        current && {
          ...current,
          response: new SmolRfTestResponseT(
            id,
            SmolRfTestStage.FAILED,
            null,
            null,
            reason
          ),
        }
    );
  }

  function timeoutFor(id: number, timeoutMs: number) {
    return window.setTimeout(() => {
      sendRef.current(
        DiagnosticMessage.SmolRfTestStopRequest,
        new SmolRfTestStopRequestT(id)
      );
      showFailure(SmolRfTestError.TIMEOUT);
    }, timeoutMs);
  }

  useDiagnosticPacket<SmolRfTestResponseT>(
    DiagnosticMessage.SmolRfTestResponse,
    (update) => {
      const run = pending.current;
      if (!run || run.id !== update.requestId) return;
      if (
        update.stage === SmolRfTestStage.COMPLETE ||
        update.stage === SmolRfTestStage.STOPPED ||
        update.stage === SmolRfTestStage.FAILED
      ) {
        endPending();
      } else if (run.mode !== 'quick') {
        window.clearTimeout(run.timeout);
        run.timeout = timeoutFor(run.id, liveTimeoutMs);
      }
      const { aToB, bToA } = update;
      const sample =
        update.stage === SmolRfTestStage.LIVE && aToB && bToA
          ? { aToB, bToA }
          : undefined;
      const time = performance.now();
      setDisplay((current) => {
        if (!current) return current;
        if (placementCount(current.mode)) {
          const guideStep = update.guideStep || current.guideStep;
          const sameStep =
            guideStep === current.guideStep &&
            update.stage !== SmolRfTestStage.GUIDE_PREPARE;
          const guideSampleAToB = updateGuidedSample(
            sameStep ? current.guideSampleAToB : undefined,
            update.guideSampleAToB
          );
          const guideSampleBToA = updateGuidedSample(
            sameStep ? current.guideSampleBToA : undefined,
            update.guideSampleBToA
          );
          const guideDeadline = update.guideRemainingMs
            ? time + update.guideRemainingMs
            : undefined;
          const stepResult =
            update.stage === SmolRfTestStage.GUIDE_STEP_COMPLETE && aToB && bToA
              ? {
                  step: guideStep,
                  aToB,
                  bToA,
                  aToBEmptyStreak: guideSampleAToB?.longestEmptyStreak ?? 0,
                  bToAEmptyStreak: guideSampleBToA?.longestEmptyStreak ?? 0,
                }
              : undefined;
          return {
            ...current,
            // A server predating the three-placement request starts a full guide at pose 1.
            mode:
              update.guideStep === 1 && current.mode === 'screening'
                ? 'guided'
                : current.mode,
            response: update,
            guideStep,
            guideDeadline,
            guideSampleAToB,
            guideSampleBToA,
            guideResults: stepResult
              ? [...current.guideResults, stepResult]
              : current.guideResults,
          };
        }
        if (!sample) return { ...current, response: update };
        return {
          ...current,
          response: update,
          sample,
          signalHistory: [
            ...current.signalHistory.filter(
              (point) => point.time >= time - rfHistoryMs
            ),
            {
              time,
              aToB: sample.aToB.hasRssi ? sample.aToB.rssiDbm : null,
              bToA: sample.bToA.hasRssi ? sample.bToA.rssiDbm : null,
            },
          ],
        };
      });
    }
  );

  useEffect(() => {
    sendRef.current = sendDiagnostic;
  }, [sendDiagnostic]);

  useEffect(() => {
    if (!isConnected) showFailure(SmolRfTestError.DISCONNECTED);
  }, [isConnected]);

  useEffect(() => {
    const stopOnLeave = () => {
      const run = pending.current;
      if (!run) return;
      sendRef.current(
        DiagnosticMessage.SmolRfTestStopRequest,
        new SmolRfTestStopRequestT(run.id)
      );
    };
    window.addEventListener('pagehide', stopOnLeave);
    return () => {
      window.removeEventListener('pagehide', stopOnLeave);
      stopOnLeave();
      if (pending.current) window.clearTimeout(pending.current.timeout);
      pending.current = null;
    };
  }, []);

  // Unknown firmware can still pass the server's RF protocol check.
  const wrongFirmware = [boardA, boardB].flatMap((board) =>
    board?.testFirmware === false ? [board.port] : []
  );
  const firmwareWarning =
    wrongFirmware.length > 0
      ? l10n.getString('diagnostics_rf-firmware-required', {
          ports: wrongFirmware.join(' / '),
        })
      : undefined;
  const ready =
    !!boardA &&
    !!boardB &&
    boardA.port !== boardB.port &&
    wrongFirmware.length === 0 &&
    isConnected &&
    (!manualResult ||
      (portStatus(boardA) === 'present' && portStatus(boardB) === 'present')) &&
    (!useGuide || (canRecommend && !history.loading && !history.unavailable));
  function start() {
    if (!ready || readingSelectedBoard || pending.current) return;
    const [id] = crypto.getRandomValues(new Uint32Array(1));
    diagnostic('rf.start', {
      requestId: id,
      mode,
      referenceB,
      port: boardA.port,
      serialA: boardA.serial,
      portB: boardB.port,
      serialB: boardB.serial,
    });
    log('[Dual-board RF] Start', {
      requestId: id,
      mode,
      previousMode: display?.mode,
      previousStage: stage === undefined ? undefined : SmolRfTestStage[stage],
    });
    const timeout = timeoutFor(id, mode === 'quick' ? 30000 : liveTimeoutMs);
    pending.current = { id, timeout, mode };
    setSwapDecision(undefined);
    setBoardChoice(undefined);
    setSelection({ a: slotKey(boardA), b: slotKey(boardB) });
    setReferenceKey('');
    setDisplay({
      boardA,
      boardB,
      referenceB,
      response: new SmolRfTestResponseT(id, SmolRfTestStage.CHECKING),
      mode,
      signalHistory: [],
      guideStep: mode === 'screening' ? 2 : 1,
      guideResults: [],
    });
    sendDiagnostic(
      DiagnosticMessage.SmolRfTestRequest,
      new SmolRfTestRequestT(
        id,
        boardA.port,
        boardB.port,
        boardA.serial ?? null,
        boardB.serial ?? null,
        mode === 'live',
        placementCount(mode) > 0,
        mode === 'screening'
      )
    );
  }

  function stop() {
    if (!pending.current || stopping) return;
    diagnostic('rf.stop', { requestId: pending.current.id });
    setStopping(true);
    sendDiagnostic(
      DiagnosticMessage.SmolRfTestStopRequest,
      new SmolRfTestStopRequestT(pending.current.id)
    );
  }

  function close() {
    stop();
    setReferenceKey('');
    setOpen(false);
    onOpenChange(false);
  }

  const status = stopping
    ? 'diagnostics_rf-stopping'
    : stage === undefined
      ? undefined
      : guideRunning
        ? undefined
        : guideCount > 0 && stage === SmolRfTestStage.COMPLETE
          ? 'diagnostics_rf-guide-complete'
          : stageLabel[stage];
  const error = response ? errorLabel[response.error] : undefined;
  useLayoutEffect(() => {
    // Start each view at the instructions or the verdict, even after scrolling history.
    if (modal.current) modal.current.scrollTop = 0;
  }, [running, completed, choice]);
  const showingRun = display && (running || completed);
  const guidedMode = placementCount(mode) > 0;
  const guide = {
    history,
    next,
    swap,
    selectSwap: (usePair: boolean) => {
      if (swap) setSwapDecision({ key: swap.key, usePair });
    },
    canRecommend,
    answer: answer ?? (next.reason === 'add' ? ('more' as const) : undefined),
    selectAnswer: (value: 'more' | 'only') => {
      setSwapDecision(undefined);
      if (plan.options)
        setBoardChoice({ key: plan.options.key, answer: value });
    },
    chooseSix: () => {
      if (next.a && next.b) setSelection({ a: next.a, b: next.b });
      chooseMode('guided');
    },
    previous: accepted ?? selection,
    boards: candidates,
    detected: boards,
    readingPort,
    consoleState,
    showHistory,
  };
  const swapLabel = l10n.getString('diagnostics_rf-swap');
  function boardSelector(role: 'a' | 'b') {
    const selected = role === 'a' ? boardA : boardB;
    const other = role === 'a' ? boardB : boardA;
    const serial = rfSerial(selected?.serial);
    const summary = plan.boards.find((board) => board.id === serial);
    const status = portStatus(selected);
    const lastSerial = rfSerial(
      role === 'a' ? display?.boardA.serial : display?.boardB.serial
    );
    const replaced =
      status === 'present' && lastSerial && serial !== lastSerial;
    const activity = selected && consoleState?.(selected.port);
    const showQuality =
      selected && (!manualResult || candidates.includes(selected));
    const qualityId = `${modeGroup}-quality-${role}`;
    const label = l10n.getString(
      role === 'a' ? 'diagnostics_rf-board-a' : 'diagnostics_rf-board-b'
    );
    return (
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-standard-bold">{label}</span>
          {manualResult && (
            <span
              aria-live="polite"
              className={
                status === 'present'
                  ? 'text-xs text-emerald-300'
                  : 'text-xs text-amber-200'
              }
            >
              {l10n.getString(
                replaced
                  ? 'diagnostics_rf-ports-changed'
                  : 'diagnostics_rf-ports-' + status
              )}
              {activity === 'open' &&
                ' · ' +
                  l10n.getString('multi_serial-title') +
                  ' · ' +
                  l10n.getString('multi_serial-open')}
            </span>
          )}
          {showQuality && (
            <span
              id={qualityId}
              role="status"
              className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-background-20"
            >
              {selected.testFirmware === false ? (
                l10n.getString('diagnostics_rf-ports-firmware')
              ) : !candidates.includes(selected) ? (
                l10n.getString('diagnostics_rf-quality-unmatched')
              ) : history.loading ? (
                l10n.getString('diagnostics_rf-history-loading')
              ) : history.unavailable ? (
                l10n.getString('diagnostics_rf-history-load-error')
              ) : summary ? (
                <RfBoardQuality board={summary} showCount />
              ) : (
                l10n.getString('diagnostics_rf-quality-empty')
              )}
            </span>
          )}
        </span>
        <select
          aria-label={label}
          aria-describedby={showQuality ? qualityId : undefined}
          className="w-full min-w-0 rounded-md border-background-60 bg-background-70 text-sm text-background-10"
          value={selected ? slotKey(selected) : ''}
          onChange={(event) => {
            const key = event.currentTarget.value;
            setSelection((previous) => ({ ...previous, [role]: key }));
            setReferenceKey('');
            if (!manualResult) setDisplay(null);
          }}
        >
          <option value="" disabled>
            {l10n.getString('diagnostics_rf-select-board')}
          </option>
          {boards.map((board) => (
            <option
              key={boardKey(board)}
              value={slotKey(board)}
              disabled={board.port === other?.port}
            >
              {board.port}
              {board.serial ? ` · ${board.serial}` : ''}
            </option>
          ))}
        </select>
      </label>
    );
  }

  const pairNotice = !useGuide &&
    boardA &&
    boardB &&
    boardA.port !== boardB.port &&
    candidates.includes(boardA) &&
    candidates.includes(boardB) && (
      <RfPairNotice
        history={history}
        serialA={boardA.serial}
        serialB={boardB.serial}
        showHistory={showHistory}
        checkingAgain={!guidedMode}
        canStart={ready && !readingSelectedBoard}
      />
    );

  const dialogContent = (
    <section className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <Typography variant="section-title" id="diagnostics_rf-title" />
        <div className="flex items-center gap-2">
          {running && (
            <Button
              variant="primary"
              disabled={stopping}
              onClick={stop}
              id="diagnostics_rf-stop"
            />
          )}
          {completed && (
            <Button
              variant="secondary"
              onClick={() => chooseMode(choice)}
              id="diagnostics_rf-back"
            />
          )}
          <Button
            variant="quaternary"
            onClick={close}
            id="serial_detection-close"
          />
        </div>
      </header>
      {!running && conflicts.length > 0 && (
        <p role="status" className="text-sm text-amber-200">
          {l10n.getString('diagnostics_rf-ports-conflict', {
            ports: conflicts.join(' / '),
          })}
        </p>
      )}
      {manualResult && (
        <section
          className="flex flex-col gap-2 rounded-lg bg-background-70 p-3"
          aria-label={l10n.getString('diagnostics_rf-ports-current')}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Typography bold id="diagnostics_rf-ports-current" />
            <span className="text-sm text-background-20" role="status">
              {firmwareWarning ??
                l10n.getString(
                  ready
                    ? 'diagnostics_rf-manual-ready'
                    : 'diagnostics_rf-manual-wait'
                )}
            </span>
          </div>
          <div className="grid min-w-0 grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            {boardSelector('a')}
            {boardSelector('b')}
            <Button
              variant="primary"
              disabled={!ready}
              onClick={start}
              id="diagnostics_rf-continue"
            />
          </div>
          {pairNotice}
        </section>
      )}
      {showingRun ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-background-20">
          {manualResult && <Typography bold id="diagnostics_rf-last-run" />}
          <span className="font-semibold text-background-10">
            {l10n.getString(
              'diagnostics_rf-mode-' +
                (smart && display.mode === 'screening' ? 'smart' : display.mode)
            )}
          </span>
          {[display.boardA, display.boardB].map(({ port, serial }, i) => (
            <span key={port} className="min-w-0 break-all">
              {i === 0 ? 'A' : 'B'} · {port}
              {serial && ' · ' + serial}
            </span>
          ))}
        </div>
      ) : (
        <>
          {!useGuide && (
            <div className="grid min-w-0 grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              {boardSelector('a')}
              <Button
                variant="quaternary"
                className="justify-self-center"
                rounded
                disabled={!ready}
                title={swapLabel}
                aria-label={swapLabel}
                onClick={() => {
                  if (!boardA || !boardB) return;
                  setSelection({ a: slotKey(boardB), b: slotKey(boardA) });
                  setReferenceKey('');
                  setDisplay(null);
                }}
              >
                <svg
                  aria-hidden="true"
                  width="21"
                  height="21"
                  className="rotate-90 sm:rotate-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M3 8h17l-4-4m5 12H4l4 4" />
                </svg>
              </Button>
              {boardSelector('b')}
            </div>
          )}
          {pairNotice}
          <fieldset className="min-w-0">
            <legend className="mb-2 text-standard-bold">
              {l10n.getString('diagnostics_rf-modes')}
            </legend>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
              {modes.map((option) => (
                <label key={option} className="flex min-w-0 cursor-pointer">
                  <input
                    type="radio"
                    name={modeGroup}
                    value={option}
                    className="peer sr-only"
                    checked={choice === option}
                    onChange={() => chooseMode(option)}
                  />
                  <span className="flex w-full flex-wrap items-center justify-center gap-1.5 rounded-lg border border-transparent bg-background-70 px-2 py-3 text-center text-sm font-semibold hover:bg-background-50 peer-checked:border-accent-background-20 peer-checked:bg-accent-background-30 peer-focus-visible:ring-2 peer-focus-visible:ring-background-10">
                    {l10n.getString('diagnostics_rf-mode-' + option)}
                    {option === 'screening' && (
                      <span className="rounded bg-white/15 px-1.5 py-0.5 text-xs">
                        {l10n.getString('diagnostics_rf-recommended')}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-sm text-background-20" aria-live="polite">
              {l10n.getString('diagnostics_rf-hint-' + choice)}
            </p>
          </fieldset>
          {useGuide && <SmartRfGuide {...guide} />}
          <div className="flex flex-col items-center gap-2">
            {(!useGuide || canRecommend) && (
              <Button
                variant="primary"
                className="min-w-48"
                disabled={!ready || readingSelectedBoard}
                onClick={start}
                id={
                  useGuide
                    ? 'diagnostics_rf-smart-start'
                    : 'diagnostics_rf-begin'
                }
              />
            )}
            {firmwareWarning ? (
              <p role="status" className="text-sm text-amber-200">
                {firmwareWarning}
              </p>
            ) : (
              !ready &&
              (!useGuide ? (
                <Typography color="secondary" id="diagnostics_rf-select-two" />
              ) : (
                canRecommend &&
                !history.loading &&
                !history.unavailable && (
                  <Typography
                    color="secondary"
                    id="diagnostics_rf-smart-wait"
                  />
                )
              ))
            )}
            {smart && (
              <button
                type="button"
                className="text-sm text-background-20 hover:underline"
                onClick={() => {
                  setBoardChoice(undefined);
                  setSwapDecision(undefined);
                  setReferenceKey('');
                  setSuggestFirstPair(!suggestFirstPair);
                }}
              >
                {l10n.getString(
                  useGuide
                    ? 'diagnostics_rf-smart-manual'
                    : 'diagnostics_rf-smart-suggest'
                )}
              </button>
            )}
            {ready && readingSelectedBoard && (
              <Typography color="secondary" id="diagnostics_usb-auto-reading" />
            )}
          </div>
        </>
      )}
      <div role="status" className="flex flex-col gap-1 empty:hidden">
        {status && (
          <Typography
            bold
            color={
              stage === SmolRfTestStage.FAILED
                ? 'text-status-warning'
                : stage === SmolRfTestStage.COMPLETE
                  ? 'text-status-success'
                  : 'primary'
            }
            id={status}
            vars={{ count: guideCount }}
          />
        )}
        {error && (
          <Typography
            color="secondary"
            id={error}
            vars={{
              port:
                typeof response?.errorPort === 'string'
                  ? response.errorPort
                  : '',
            }}
          />
        )}
      </div>
      {display && (
        <TestDebugBoundary
          key={display.response.requestId}
          area="rf-run"
          context={{
            requestId: display.response.requestId,
            mode: display.mode,
            stage: SmolRfTestStage[display.response.stage],
            pose: guideCount ? display.guideStep : 0,
            completed: display.guideResults.length,
          }}
          onFailure={() => {
            if (pending.current?.id === display.response.requestId) stop();
          }}
        >
          {guideCount > 0 &&
            (guideRunning || completed || display.guideResults.length > 0) && (
              <GuidedRfTest
                simple={simple && guideCount === 3}
                diagnosis={
                  savedRow?.review === 'accepted'
                    ? {
                        requestId: display.response.requestId,
                        history,
                        serialA: saved?.serialA || display.boardA.serial,
                        serialB: saved?.serialB || display.boardB.serial,
                        referenceB: display.referenceB,
                        superseded:
                          !!savedRow.link &&
                          history.network
                            .get(savedRow.link.a)
                            ?.get(savedRow.link.b) !== savedRow.link,
                      }
                    : undefined
                }
                review={
                  completed && (
                    <RfRunReview
                      {...guide}
                      smart={smart}
                      row={savedRow}
                      ready={ready && !readingSelectedBoard}
                      onContinue={start}
                      onRetry={() => chooseMode(choice)}
                    />
                  )
                }
                step={display.guideStep}
                count={guideCount}
                deadline={display.guideDeadline}
                stage={display.response.stage}
                results={display.guideResults}
                aToB={display.guideSampleAToB}
                bToA={display.guideSampleBToA}
              />
            )}
          {display.mode === 'live' && display.sample && (
            <RfLiveResults
              sample={display.sample}
              history={display.signalHistory}
            />
          )}
          {display.mode === 'quick' && response?.aToB && response.bToA && (
            <RfResults
              display={display}
              aToB={response.aToB}
              bToA={response.bToA}
            />
          )}
        </TestDebugBoundary>
      )}
      {!showingRun && guidedMode && !useGuide && (
        <details className="rounded-lg bg-background-70 px-3 py-2.5">
          <summary className="cursor-pointer text-standard-bold">
            {l10n.getString('diagnostics_rf-advanced')}
            {referenceB && (
              <span className="ml-3 text-sm font-medium text-sky-300">
                {l10n.getString('diagnostics_rf-diagnosis-reference-b')}
              </span>
            )}
          </summary>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="rounded border-background-40 bg-background-80 text-accent-background-30"
              checked={referenceB}
              disabled={!ready || !rfSerial(boardB?.serial)}
              onChange={(event) =>
                setReferenceKey(
                  event.target.checked && boardB ? boardKey(boardB) : ''
                )
              }
            />
            {l10n.getString('diagnostics_rf-reference-b')}
          </label>
          <p className="mt-1 text-sm text-background-20">
            {l10n.getString('diagnostics_rf-evaluation-reference')}
          </p>
        </details>
      )}
      {isOpen && !running && (
        <TestDebugBoundary area="rf-history">
          <RfTestHistory history={history} detailsRef={historyDetails} />
        </TestDebugBoundary>
      )}
    </section>
  );

  return (
    <>
      <Button
        variant="primary"
        icon={
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
            <path d="M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" />
          </svg>
        }
        aria-haspopup="dialog"
        onClick={() => {
          if (!pending.current) {
            setMode('screening');
            setSuggestFirstPair(false);
            setSwapDecision(undefined);
            setBoardChoice(undefined);
            setDisplay(null);
          }
          setOpen(true);
          onOpenChange(true);
        }}
        id="diagnostics_rf-title"
      />
      <BaseModal
        isOpen={isOpen}
        onRequestClose={close}
        contentRef={(element) => {
          modal.current = element;
        }}
        contentLabel={l10n.getString('diagnostics_rf-title')}
        appendClasses={`max-h-[90dvh] w-[calc(100%-1rem)] max-w-5xl overflow-y-auto ${running && guideCount ? 'min-h-[min(27rem,90dvh)]' : ''}`}
      >
        {dialogContent}
      </BaseModal>
    </>
  );
}

function RfResults({
  display,
  aToB,
  bToA,
}: {
  display: RunDisplay;
  aToB: SmolRfTestDirectionT;
  bToA: SmolRfTestDirectionT;
}) {
  const { l10n } = useLocalization();
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const rows = [
    {
      label: 'A → B',
      sender: display.boardA.port,
      receiver: display.boardB.port,
      result: aToB,
    },
    {
      label: 'B → A',
      sender: display.boardB.port,
      receiver: display.boardA.port,
      result: bToA,
    },
  ];
  return (
    <div className="overflow-x-auto rounded-md bg-background-70">
      <table className="w-full text-right text-sm tabular-nums">
        <thead className="text-background-30">
          <tr>
            {['direction', 'sent', 'received', 'loss', 'rssi'].map((column) => (
              <th
                key={column}
                scope="col"
                className="whitespace-nowrap px-2 py-2 font-medium first:text-left"
              >
                {l10n.getString(`diagnostics_rf-${column}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, sender, receiver, result }) => (
            <tr key={label} className="border-t border-background-60">
              <th
                scope="row"
                className="whitespace-nowrap px-2 py-2 text-left font-medium"
              >
                {label}
                <span className="block text-xs text-background-30">
                  {sender} → {receiver}
                </span>
              </th>
              <td className="px-2 py-2">{number.format(result.sent)}</td>
              <td className="px-2 py-2">{number.format(result.received)}</td>
              <td className="whitespace-nowrap px-2 py-2">
                {result.sent
                  ? `${number.format(((result.sent - result.received) / result.sent) * 100)}%`
                  : '—'}
              </td>
              <td className="whitespace-nowrap px-2 py-2">
                {result.hasRssi ? `${number.format(result.rssiDbm)} dBm` : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
