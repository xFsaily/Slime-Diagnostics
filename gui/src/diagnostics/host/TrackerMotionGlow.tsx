import { useTracker } from '@/hooks/tracker';
import type { TrackerReadout } from './tracker-connection';

// Keep the motion history local to this sensor, independent of card selection.
export function TrackerMotionGlow({
  tracker,
}: Pick<TrackerReadout, 'tracker'>) {
  const { useVelocity } = useTracker(tracker);
  const radius = Math.floor(useVelocity() * 8);
  if (!radius) return null;

  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-lg"
      style={{
        boxShadow: `0 0 ${radius}px ${radius}px rgb(var(--accent-background-30))`,
      }}
    />
  );
}
