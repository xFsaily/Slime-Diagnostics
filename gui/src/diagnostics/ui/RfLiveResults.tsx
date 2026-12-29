import { useLocalization } from '@fluent/react';
import { useEffect, useRef } from 'react';
import type { SmolRfTestDirectionT } from '@/diagnostics/generated/diagnostics_generated';

export type RfLiveSample = {
  aToB: SmolRfTestDirectionT;
  bToA: SmolRfTestDirectionT;
};

export type RfSignalPoint = {
  time: number;
  aToB: number | null;
  bToA: number | null;
};

export const rfHistoryMs = 30000;

const signalDirections = [
  { key: 'aToB', label: 'A → B', color: '#35b9e6', dash: [] },
  { key: 'bToA', label: 'B → A', color: '#ffb86b', dash: [5, 4] },
] as const;

export function RfLiveResults({
  sample,
  history,
}: {
  sample: RfLiveSample;
  history: RfSignalPoint[];
}) {
  const { l10n } = useLocalization();
  const { aToB, bToA } = sample;
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat(undefined, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  const loss = ({ sent, received }: SmolRfTestDirectionT) =>
    sent > 0 ? percent.format((sent - received) / sent) : '—';
  const counts = [
    ['diagnostics_rf-live-sent', aToB.sent],
    ['diagnostics_rf-live-received', aToB.received],
    ['diagnostics_rf-live-returned', bToA.received],
  ] as const;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg bg-background-70 p-4">
          <h3 className="mb-2 text-sm text-background-10">
            {l10n.getString('diagnostics_rf-live-signal')}
          </h3>
          <dl className="grid grid-cols-2 gap-3">
            {signalDirections.map(({ key, label, color }) => (
              <div key={key} className="min-w-0">
                <dt className="flex items-center gap-2 text-sm text-background-10">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                  {label}
                </dt>
                <dd className="mt-1 font-semibold tabular-nums">
                  {sample[key].hasRssi ? (
                    <>
                      <span className="text-3xl">
                        {number.format(sample[key].rssiDbm)}
                      </span>
                      <span className="ml-1 text-sm text-background-20">
                        dBm
                      </span>
                    </>
                  ) : (
                    <span className="text-xl text-status-warning">
                      {l10n.getString('diagnostics_rf-live-no-signal')}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="rounded-lg bg-background-70 p-4">
          <h3 className="mb-2 text-sm text-background-10">
            {l10n.getString('diagnostics_rf-live-window')}
          </h3>
          <dl className="grid grid-cols-3 gap-2">
            {counts.map(([label, count]) => (
              <div key={label}>
                <dt className="text-xs text-background-20">
                  {l10n.getString(label)}
                </dt>
                <dd className="text-2xl font-semibold tabular-nums">
                  {number.format(count)}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
            <span>
              {l10n.getString('diagnostics_rf-live-forward-loss', {
                loss: loss(aToB),
              })}
            </span>
            <span>
              {l10n.getString('diagnostics_rf-live-return-loss', {
                loss: loss(bToA),
              })}
            </span>
          </div>
        </div>
      </div>
      <SignalTrend history={history} />
    </div>
  );
}

function SignalTrend({ history }: { history: RfSignalPoint[] }) {
  const { l10n } = useLocalization();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const latest = history.at(-1);
    if (!canvas || !context || !latest) return;

    function draw() {
      if (!canvas || !context || !latest) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (width < 70 || height < 40) return;
      const pixelRatio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      context.scale(pixelRatio, pixelRatio);

      const left = 40;
      const top = 10;
      const right = width - 16;
      const bottom = height - 23;
      const x = (time: number) =>
        right - ((latest.time - time) / rfHistoryMs) * (right - left);
      const y = (rssi: number) =>
        top + (Math.max(0, Math.min(130, -rssi)) / 130) * (bottom - top);
      const style = getComputedStyle(canvas);
      context.font = `11px ${style.fontFamily}`;
      context.fillStyle = style.color;
      context.strokeStyle = style.color;
      context.textAlign = 'right';
      context.textBaseline = 'middle';
      for (const dbm of [0, -30, -60, -90, -120]) {
        const row = y(dbm);
        context.fillText(String(dbm), left - 7, row);
        context.globalAlpha = 0.24;
        context.beginPath();
        context.moveTo(left, row);
        context.lineTo(right, row);
        context.stroke();
        context.globalAlpha = 1;
      }
      context.textBaseline = 'top';
      for (const seconds of [30, 20, 10, 0]) {
        const column = x(latest.time - seconds * 1000);
        context.textAlign = seconds === 0 ? 'right' : 'center';
        context.fillText(seconds ? `−${seconds}s` : '0s', column, bottom + 5);
      }

      context.lineWidth = 2;
      context.lineJoin = 'round';
      for (const { key, color, dash } of signalDirections) {
        context.strokeStyle = color;
        context.fillStyle = color;
        context.setLineDash([...dash]);
        context.beginPath();
        let previous: RfSignalPoint | undefined;
        for (const point of history) {
          const rssi = point[key];
          if (rssi === null) {
            previous = undefined;
            continue;
          }
          if (previous && point.time - previous.time < 1500) {
            context.lineTo(x(point.time), y(rssi));
          } else {
            context.moveTo(x(point.time), y(rssi));
          }
          previous = point;
        }
        context.stroke();
        const current = latest[key];
        if (current !== null) {
          context.beginPath();
          context.arc(right, y(current), 3, 0, 2 * Math.PI);
          context.fill();
        }
      }
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [history]);

  const title = l10n.getString('diagnostics_rf-live-trend');
  return (
    <figure className="min-w-0 rounded-lg bg-background-80 px-3 pt-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-background-10">
        <span>{title}</span>
        <span className="flex gap-3 text-xs">
          {signalDirections.map(({ key, label, color }) => (
            <span key={key} className="flex items-center gap-1.5">
              <span
                className="h-0.5 w-3"
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
              {label}
            </span>
          ))}
        </span>
      </figcaption>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={title}
        className="block h-44 w-full text-background-20"
      />
    </figure>
  );
}
