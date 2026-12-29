export const rfGrades = ['excellent', 'good', 'pass', 'poor', 'abnormal'] as const;
export type RfGrade = (typeof rfGrades)[number];

const signalGrades = ['excellent', 'good', 'poor'] as const;

// RSSI lower bounds for excellent, good, and poor in each placement.
const signalLimits = [
  [-29, -39, -47],
  [-18, -20, -24],
  [-24, -29, -40],
  [-52, -60, -79],
  [-52, -58, -68],
  [-50, -57, -67],
] as const;

const lossLimits = [0.005, 0.02, 0.05, 0.15];
export const consecutiveEmptyRoundsLimit = 3;

export function getRfSignalGoodThreshold(step: number) {
  return signalLimits[step - 1]?.[1];
}

export function getRfSignalGrade(step: number, rssi: number): RfGrade | undefined {
  const limits = signalLimits[step - 1];
  if (!limits || !Number.isFinite(rssi)) return undefined;
  return signalGrades[limits.findIndex((limit) => rssi >= limit)] ?? 'abnormal';
}

export function getRfDeliveryGrade(
  sent: number,
  received: number,
  longestEmptyStreak = 0
): RfGrade | undefined {
  if (sent <= 0) return undefined;
  if (longestEmptyStreak >= consecutiveEmptyRoundsLimit) return 'abnormal';
  const loss = (sent - received) / sent;
  return rfGrades[lossLimits.findIndex((limit) => loss <= limit)] ?? 'abnormal';
}

export function getRfOverallGrade(worstDelivery: RfGrade, allSignalsGood: boolean) {
  if (worstDelivery === 'poor' || worstDelivery === 'abnormal') {
    return worstDelivery;
  }
  return worstDelivery === 'excellent' && allSignalsGood ? 'excellent' : 'good';
}
