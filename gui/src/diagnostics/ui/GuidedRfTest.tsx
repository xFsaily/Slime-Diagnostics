import { useLocalization } from '@fluent/react';
import { useEffect, useState } from 'react';
import {
  SmolRfTestStage,
  type SmolRfTestDirectionT,
} from '@/diagnostics/generated/diagnostics_generated';
import { Typography } from '@/components/commons/Typography';
import { RfBoardDiagnosis, type RfDiagnosisSource } from './RfBoardDiagnosis';
import {
  poseLabels,
  rfLink,
  rfSignalState,
  rfWeakMarginDb,
} from './rf-diagnosis';
import {
  consecutiveEmptyRoundsLimit,
  getRfDeliveryGrade,
  getRfOverallGrade,
  getRfSignalGoodThreshold,
  getRfSignalGrade,
  type RfGrade,
  rfGrades,
} from './rf-grades';

export type GuidedRfResult = {
  step: number;
  aToB: SmolRfTestDirectionT;
  bToA: SmolRfTestDirectionT;
  aToBEmptyStreak: number;
  bToAEmptyStreak: number;
};

export type GuidedRfSample = {
  sample: SmolRfTestDirectionT;
  emptyStreak: number;
  longestEmptyStreak: number;
};

const directions = [
  {
    result: 'aToB',
    emptyStreak: 'aToBEmptyStreak',
    label: 'diagnostics_rf-evaluation-tx',
  },
  {
    result: 'bToA',
    emptyStreak: 'bToAEmptyStreak',
    label: 'diagnostics_rf-evaluation-rx',
  },
] as const;

const gradeColors: Record<RfGrade, string> = {
  excellent: 'bg-emerald-500/15 text-emerald-300',
  good: 'bg-sky-500/15 text-sky-300',
  pass: 'bg-background-50 text-background-10',
  poor: 'bg-amber-500/15 text-amber-300',
  abnormal: 'bg-red-500/15 text-red-300',
};

const formatNumber = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
});

export function GuidedRfTest({
  simple = false,
  step,
  count,
  deadline,
  stage,
  results,
  aToB,
  bToA,
  diagnosis,
  review,
}: {
  simple?: boolean;
  step: number;
  count: number;
  deadline?: number;
  stage: SmolRfTestStage;
  results: GuidedRfResult[];
  aToB?: GuidedRfSample;
  bToA?: GuidedRfSample;
  diagnosis?: RfDiagnosisSource;
  review?: React.ReactNode;
}) {
  const { l10n } = useLocalization();
  const pose = poseLabels(step);
  const moving = stage === SmolRfTestStage.GUIDE_PREPARE;
  const measuring = stage === SmolRfTestStage.GUIDE_MEASURE;
  const active =
    moving || measuring || stage === SmolRfTestStage.GUIDE_STEP_COMPLETE;
  const position = results.length + (results.at(-1)?.step === step ? 0 : 1);
  const gap = l10n.getString(pose.gap);
  const title = l10n.getString('diagnostics_rf-guide-step', {
    step: position,
    count,
    orientation: l10n.getString(pose.orientation),
    gap,
  });

  return (
    <div className="flex flex-col gap-3">
      {active && (
        <div className="grid items-center gap-3 rounded-lg bg-background-70 p-3 sm:min-h-60 sm:grid-cols-2">
          <div className="mx-auto w-full max-w-[402px]">
            <img
              src={`/images/rf-guide/pose-${step}.png`}
              alt={title}
              width={402}
              height={198}
              className="block h-auto w-full rounded-md"
              style={
                count === 3
                  ? {
                      clipPath:
                        'polygon(12% 0, 100% 0, 100% 100%, 0 100%, 0 20%, 12% 20%)',
                    }
                  : undefined
              }
            />
          </div>
          <div className="flex flex-col gap-1">
            <Typography bold>{title}</Typography>
            <Typography
              color="secondary"
              id="diagnostics_rf-guide-signal-good"
              vars={{ dbm: getRfSignalGoodThreshold(step) }}
            />
            {(moving || measuring) && (
              <>
                <div role="status">
                  <Typography
                    id={
                      moving
                        ? 'diagnostics_rf-guide-prepare'
                        : 'diagnostics_rf-guide-measure'
                    }
                    bold
                  />
                </div>
                {deadline !== undefined && (
                  <GuideCountdown deadline={deadline} />
                )}
              </>
            )}
            {moving && (
              <Typography
                color="secondary"
                id={
                  pose.standardGap
                    ? 'diagnostics_rf-guide-standard-help'
                    : 'diagnostics_rf-guide-near-help'
                }
              />
            )}
            {measuring && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <LiveSignal
                  step={step}
                  label={directions[0].label}
                  current={aToB}
                />
                <LiveSignal
                  step={step}
                  label={directions[1].label}
                  current={bToA}
                />
              </div>
            )}
          </div>
        </div>
      )}
      {stage === SmolRfTestStage.COMPLETE ? (
        <GuidedRfReport
          simple={simple}
          results={results}
          count={count}
          diagnosis={diagnosis}
          review={review}
        />
      ) : active && results.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-background-20">
            {l10n.getString('diagnostics_rf-guide-complete', {
              count: results.length,
            })}
          </summary>
          <div className="mt-2">
            <GuidedResults results={results} simple={simple} />
          </div>
        </details>
      ) : (
        results.length > 0 && (
          <GuidedResults results={results} simple={simple} />
        )
      )}
    </div>
  );
}

function GuideCountdown({ deadline }: { deadline: number }) {
  const { l10n } = useLocalization();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => tick((previous) => previous + 1),
      100
    );
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  return (
    <div className="text-3xl font-semibold tabular-nums" aria-live="off">
      {l10n.getString('diagnostics_rf-guide-countdown', { seconds })}
    </div>
  );
}

export function GradeBadge({ grade }: { grade: RfGrade }) {
  const { l10n } = useLocalization();
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold ${gradeColors[grade]}`}
    >
      {l10n.getString(`diagnostics_rf-grade-${grade}`)}
    </span>
  );
}

// Keep poor delivery visible. For stable delivery, give the same signal
// verdict in the current report and in the collapsed history entry.
export function RfOverallBadge({
  grade,
  signal,
}: {
  grade: RfGrade;
  signal: ReturnType<typeof rfSignalState>;
}) {
  const { l10n } = useLocalization();
  if (signal === 'stable' || (grade !== 'good' && grade !== 'excellent'))
    return <GradeBadge grade={grade} />;
  return (
    <span
      className={`text-sm font-semibold ${signal === 'slight' ? 'text-sky-300' : 'text-amber-200'}`}
    >
      {l10n.getString('diagnostics_rf-summary-' + signal)}
    </span>
  );
}

function LiveSignal({
  step,
  label,
  current,
}: {
  step: number;
  label: string;
  current?: GuidedRfSample;
}) {
  const { l10n } = useLocalization();
  const sample = current?.sample;
  const rssi = sample?.hasRssi ? sample.rssiDbm : undefined;
  const grade = rssi !== undefined ? getRfSignalGrade(step, rssi) : undefined;
  const showOutage = (current?.emptyStreak ?? 0) >= consecutiveEmptyRoundsLimit;

  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md bg-background-80 p-2.5">
      <span className="text-xs text-background-20">
        {l10n.getString(label)}
      </span>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        {rssi !== undefined ? (
          <span className="whitespace-nowrap text-2xl font-semibold tabular-nums">
            {formatNumber.format(rssi)}{' '}
            <span className="text-xs text-background-30">dBm</span>
          </span>
        ) : (
          <span className="text-sm text-background-30">
            {l10n.getString(
              sample
                ? 'diagnostics_rf-live-no-signal'
                : 'diagnostics_rf-evaluation-awaiting'
            )}
          </span>
        )}
        {showOutage ? (
          <GradeBadge grade="abnormal" />
        ) : (
          grade && <GradeBadge grade={grade} />
        )}
      </div>
      {sample && (
        <span className="text-xs text-background-30">
          {l10n.getString(
            showOutage
              ? 'diagnostics_rf-evaluation-empty-streak'
              : 'diagnostics_rf-evaluation-current-packets',
            {
              received: sample.received,
              sent: sample.sent,
              count: current?.emptyStreak ?? 0,
            }
          )}
        </span>
      )}
    </div>
  );
}

function compareDelivery(
  a: { grade?: RfGrade; loss: number; emptyRounds: number },
  b: { grade?: RfGrade; loss: number; emptyRounds: number }
) {
  return (
    rfGrades.indexOf(b.grade ?? 'abnormal') -
      rfGrades.indexOf(a.grade ?? 'abnormal') ||
    b.loss - a.loss ||
    b.emptyRounds - a.emptyRounds
  );
}

export function evaluateGuidedResults(
  results: GuidedRfResult[],
  count: number
) {
  const evaluations = directions.map(({ result, emptyStreak, label }) => {
    const measurements = results.map((pose, index) => {
      const { sent, received, hasRssi, rssiDbm } = pose[result];
      return {
        label,
        position: index + 1,
        grade:
          Number.isInteger(sent) &&
          Number.isInteger(received) &&
          received >= 0 &&
          received <= sent
            ? getRfDeliveryGrade(sent, received, pose[emptyStreak])
            : undefined,
        loss: sent > 0 ? ((sent - received) / sent) * 100 : 0,
        emptyRounds: pose[emptyStreak],
        signalGrade: hasRssi ? getRfSignalGrade(pose.step, rssiDbm) : undefined,
      };
    });
    const missing = measurements.some(({ grade }) => grade === undefined);
    const [worst] = [...measurements].sort(compareDelivery);
    return { result, label, measurements, missing, worst };
  });
  const measurements = evaluations.flatMap(({ measurements }) => measurements);
  const steps = results.map(({ step }) => step);
  const expected = count === 3 ? [2, 5, 6] : [1, 2, 3, 4, 5, 6];
  const complete =
    results.length === count &&
    expected.every((step) => steps.includes(step)) &&
    evaluations.every(({ missing }) => !missing);
  const failedSteps = steps.filter((_, index) =>
    evaluations.some(
      ({ measurements }) => measurements[index].grade === 'abnormal'
    )
  );
  const unstableSteps = steps.filter((_, index) =>
    evaluations.some(({ measurements }) => {
      const grade = measurements[index].grade;
      return grade === 'poor' || grade === 'abnormal';
    })
  );
  const [worst] = [...measurements].sort(compareDelivery);
  const weakSteps = [
    ...new Set(
      measurements
        .filter(
          ({ signalGrade }) =>
            signalGrade === 'poor' || signalGrade === 'abnormal'
        )
        .map(({ position }) => position)
    ),
  ].sort((a, b) => a - b);
  const allSignalsGood = measurements.every(
    ({ signalGrade }) => signalGrade === 'excellent' || signalGrade === 'good'
  );
  const overall: RfGrade | undefined =
    complete && worst?.grade
      ? getRfOverallGrade(worst.grade, allSignalsGood)
      : undefined;
  // Keep the physical placement ID. Screening positions 1–3 are poses 2, 5, 6.
  const signals = results.flatMap(({ step, aToB, bToA }) => {
    const good = getRfSignalGoodThreshold(step);
    if (
      good === undefined ||
      ![aToB, bToA].every(
        (d) => d.received > 0 && d.hasRssi && Number.isFinite(d.rssiDbm)
      )
    )
      return [];
    return [{ step, good, rssi: Math.min(aToB.rssiDbm, bToA.rssiDbm) }];
  });
  return {
    evaluations,
    overall,
    worst,
    weakSteps,
    steps,
    failedSteps,
    unstableSteps,
    signals,
  };
}

export function GuidedRfReport({
  simple = false,
  results,
  count,
  diagnosis,
  review,
}: {
  simple?: boolean;
  results: GuidedRfResult[];
  count: number;
  diagnosis?: RfDiagnosisSource;
  review?: React.ReactNode;
}) {
  const { l10n } = useLocalization();
  const assessment = evaluateGuidedResults(results, count);
  const { evaluations, overall, worst, weakSteps } = assessment;
  const signal = rfSignalState(assessment);
  const packets = simple
    ? results.flatMap(({ aToB, bToA }) => [aToB, bToA])
    : [];
  const signalNote =
    (overall === 'excellent' || overall === 'good') && signal !== 'stable';
  const lowSteps = weakSteps.filter((position) => {
    const pose = results[position - 1];
    const good = getRfSignalGoodThreshold(pose.step);
    return (
      good !== undefined &&
      [pose.aToB, pose.bToA].some(
        (d) => d.hasRssi && good - d.rssiDbm >= rfWeakMarginDb
      )
    );
  });
  const slightSteps = weakSteps.filter((step) => !lowSteps.includes(step));

  return (
    <>
      <section
        className="flex flex-col gap-1 rounded-lg bg-background-70 p-3"
        aria-label={l10n.getString('diagnostics_rf-evaluation-overall')}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Typography
            bold
            id={
              simple
                ? 'diagnostics_rf-pair-result'
                : 'diagnostics_rf-evaluation-overall'
            }
          />
          {overall && <RfOverallBadge grade={overall} signal={signal} />}
          {simple && overall && (
            <span className="ml-auto text-sm text-background-20 tabular-nums">
              {l10n.getString('diagnostics_rf-pair-packets', {
                received: packets.reduce((sum, d) => sum + d.received, 0),
                sent: packets.reduce((sum, d) => sum + d.sent, 0),
              })}
            </span>
          )}
        </div>
        <Typography
          id={
            signalNote
              ? 'diagnostics_rf-summary-help-' + signal
              : overall
                ? `diagnostics_rf-evaluation-overall-${overall}`
                : 'diagnostics_rf-evaluation-incomplete'
          }
        />
        {overall && worst.loss > 0 && (
          <Typography
            color="secondary"
            id={
              worst.emptyRounds >= consecutiveEmptyRoundsLimit
                ? 'diagnostics_rf-evaluation-overall-outage'
                : 'diagnostics_rf-evaluation-overall-loss'
            }
            vars={{
              step: worst.position,
              direction: l10n.getString(worst.label),
              loss: formatNumber.format(worst.loss),
              count: worst.emptyRounds,
            }}
          />
        )}
        {overall &&
          [lowSteps, slightSteps].map(
            (positions, index) =>
              positions.length > 0 && (
                <Typography
                  key={index}
                  color="secondary"
                  id={
                    index === 0
                      ? 'diagnostics_rf-evaluation-overall-weak'
                      : 'diagnostics_rf-evaluation-overall-slight'
                  }
                  vars={{
                    steps: new Intl.ListFormat(undefined, {
                      type: 'unit',
                    }).format(
                      positions.map((step) => formatNumber.format(step))
                    ),
                  }}
                />
              )
          )}
      </section>
      {simple && results.length > 0 && (
        <div className="flex flex-col gap-2">
          <GuidedResults results={results} simple />
          <span className="text-sm text-background-20">
            {l10n.getString('diagnostics_rf-pair-help')}
          </span>
        </div>
      )}
      {review}
      {overall && diagnosis && (
        <RfBoardDiagnosis
          {...diagnosis}
          link={rfLink(diagnosis.serialA, diagnosis.serialB, assessment)}
        />
      )}
      {results.length > 0 && (
        <section
          className="flex flex-col gap-2"
          aria-label={l10n.getString('diagnostics_rf-evaluation-summary')}
        >
          <Typography bold id="diagnostics_rf-evaluation-summary" />
          <div className="grid grid-cols-2 gap-2">
            {evaluations.map(({ result, label, missing, worst }) => (
              <div
                key={result}
                className="flex min-w-0 flex-col gap-1 rounded-md bg-background-70 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">
                    {l10n.getString(label)}
                  </span>
                  {overall && worst.grade && <GradeBadge grade={worst.grade} />}
                  {overall && (
                    <span className="ml-auto text-sm tabular-nums">
                      {results.reduce(
                        (sum, pose) => sum + pose[result].received,
                        0
                      )}{' '}
                      /{' '}
                      {results.reduce(
                        (sum, pose) => sum + pose[result].sent,
                        0
                      )}
                    </span>
                  )}
                </div>
                <span className="text-xs text-background-30">
                  {!overall || missing
                    ? l10n.getString('diagnostics_rf-evaluation-incomplete')
                    : worst.loss === 0
                      ? l10n.getString('diagnostics_rf-evaluation-all-received')
                      : l10n.getString('diagnostics_rf-evaluation-worst', {
                          step: worst.position,
                          loss: formatNumber.format(worst.loss),
                        })}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      {!simple && results.length > 0 && <GuidedResults results={results} />}
    </>
  );
}

function GuidedResults({
  results,
  simple = false,
}: {
  results: GuidedRfResult[];
  simple?: boolean;
}) {
  const { l10n } = useLocalization();
  function direction(
    step: number,
    { sent, received, rssiDbm, hasRssi }: SmolRfTestDirectionT,
    emptyStreak: number
  ) {
    const deliveryGrade = getRfDeliveryGrade(sent, received, emptyStreak);
    const valid = received > 0 && hasRssi && Number.isFinite(rssiDbm);
    const signalGrade = valid ? getRfSignalGrade(step, rssiDbm) : undefined;
    if (simple) {
      const loss = sent > 0 ? ((sent - received) / sent) * 100 : undefined;
      const outage = emptyStreak >= consecutiveEmptyRoundsLimit;
      return (
        <>
          <div className="flex flex-wrap items-center justify-end gap-1.5 font-semibold">
            {valid ? `${formatNumber.format(rssiDbm)} dBm` : '—'}
            {signalGrade && <GradeBadge grade={signalGrade} />}
          </div>
          <div
            className={`mt-1 flex flex-wrap justify-end gap-x-2 text-xs ${outage || deliveryGrade === 'abnormal' ? 'text-red-300' : deliveryGrade === 'poor' ? 'text-amber-200' : 'text-background-20'}`}
          >
            <span>
              {received} / {sent}
            </span>
            {loss !== undefined && (
              <span>
                {l10n.getString('diagnostics_rf-guide-loss', {
                  loss: formatNumber.format(loss),
                })}
              </span>
            )}
            {deliveryGrade && <GradeBadge grade={deliveryGrade} />}
            {outage && (
              <span>
                {l10n.getString('diagnostics_rf-evaluation-empty-streak', {
                  count: emptyStreak,
                })}
              </span>
            )}
          </div>
        </>
      );
    }
    return (
      <>
        <div className="flex flex-wrap items-center justify-end gap-1">
          {received} / {sent}
          {deliveryGrade && <GradeBadge grade={deliveryGrade} />}
        </div>
        <div className="text-xs text-background-30">
          {sent > 0
            ? l10n.getString('diagnostics_rf-guide-loss', {
                loss: formatNumber.format(((sent - received) / sent) * 100),
              })
            : '—'}
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-end gap-1 text-xs text-background-30">
          {hasRssi ? `${formatNumber.format(rssiDbm)} dBm` : '—'}
          {signalGrade && <GradeBadge grade={signalGrade} />}
        </div>
      </>
    );
  }

  return (
    <div className="overflow-x-auto rounded-md bg-background-70">
      <table className="w-full table-fixed text-sm tabular-nums">
        <thead className="text-background-30">
          <tr>
            <th scope="col" className="p-2 text-left">
              {l10n.getString('diagnostics_rf-guide-placement')}
            </th>
            <th scope="col" className="p-2 text-right">
              {simple ? 'A → B' : l10n.getString(directions[0].label)}
            </th>
            <th scope="col" className="p-2 text-right">
              {simple ? 'B → A' : l10n.getString(directions[1].label)}
            </th>
          </tr>
        </thead>
        <tbody>
          {results.map(
            ({ step, aToB, bToA, aToBEmptyStreak, bToAEmptyStreak }, index) => {
              const pose = poseLabels(step);
              const good = getRfSignalGoodThreshold(step);
              return (
                <tr key={step} className="border-t border-background-60">
                  <th scope="row" className="p-2 text-left font-medium">
                    {index + 1}. {l10n.getString(pose.orientation)}
                    <span
                      className={
                        simple
                          ? 'ml-1 text-xs text-background-20'
                          : 'block text-xs text-background-30'
                      }
                    >
                      {l10n.getString(pose.gap)}
                    </span>
                    {simple && good !== undefined && (
                      <span className="block text-xs text-background-20">
                        {l10n.getString('diagnostics_rf-pair-good', {
                          dbm: good,
                        })}
                      </span>
                    )}
                  </th>
                  <td className="p-2 text-right">
                    {direction(step, aToB, aToBEmptyStreak)}
                  </td>
                  <td className="p-2 text-right">
                    {direction(step, bToA, bToAEmptyStreak)}
                  </td>
                </tr>
              );
            }
          )}
        </tbody>
      </table>
    </div>
  );
}
