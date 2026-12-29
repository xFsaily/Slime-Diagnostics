import type { RfGrade } from './rf-grades';

const orientations = ['parallel', 'end-to-end', 'perpendicular'] as const;

export function poseLabels(step: number) {
  const standardGap = step > orientations.length;
  return {
    orientation: `diagnostics_rf-guide-${orientations[(step - 1) % orientations.length]}`,
    gap: standardGap ? 'diagnostics_rf-guide-standard-gap' : 'diagnostics_rf-guide-near',
    standardGap,
  };
}

type RfSignal = { step: number; good: number; rssi: number };

export type RfLink = {
  a: string;
  b: string;
  grade: RfGrade;
  worstLoss: number;
  steps: number[];
  failedSteps: number[];
  unstableSteps: number[];
  signals: RfSignal[];
};

export function rfSerial(value: unknown) {
  if (typeof value !== 'string') return '';
  const id = value.trim().toUpperCase();
  return /^(?:MI_[0-9A-F]{2}|COM\d+|UNKNOWN|N\/?A|NONE|NULL|0+|-+)$/.test(id) ? '' : id;
}

export function rfLink(
  serialA: unknown,
  serialB: unknown,
  assessment: {
    overall?: RfGrade;
    worst?: { loss: number };
    steps: number[];
    failedSteps: number[];
    unstableSteps: number[];
    signals: RfSignal[];
  }
): RfLink | undefined {
  const a = rfSerial(serialA);
  const b = rfSerial(serialB);
  if (!a || !b || a === b || !assessment.overall) return;
  return {
    a,
    b,
    grade: assessment.overall,
    worstLoss: assessment.worst?.loss ?? 0,
    steps: assessment.steps,
    failedSteps: assessment.failedSteps,
    unstableSteps: assessment.unstableSteps,
    signals: assessment.signals,
  };
}

// One undirected edge per pair. The server supplies newest records first.
export type RfNetwork = Map<string, Map<string, RfLink>>;

export function rfNetwork(newestFirst: (RfLink | undefined)[]): RfNetwork {
  const network: RfNetwork = new Map();
  for (const link of newestFirst) {
    if (!link || network.get(link.a)?.has(link.b)) continue;
    for (const [from, to] of [
      [link.a, link.b],
      [link.b, link.a],
    ]) {
      if (!network.has(from)) network.set(from, new Map());
      network.get(from)?.set(to, link);
    }
  }
  return network;
}

function stable(link?: RfLink) {
  return link?.grade === 'excellent' || link?.grade === 'good';
}

// This margin changes follow-up priority, never the grade or reference criteria.
export const rfWeakMarginDb = 3;
const screeningSteps = [2, 5, 6];

function low(signal: RfSignal) {
  return signal.good - signal.rssi >= rfWeakMarginDb;
}

type SignalSample = Pick<RfLink, 'steps' | 'signals'>;

function missingSignal(link: SignalSample, step: number) {
  return !link.signals.some((s) => s.step === step && Number.isFinite(s.rssi));
}

export function rfSignalState(
  link: SignalSample
): 'incomplete' | 'weak' | 'slight' | 'stable' {
  if (link.steps.some((step) => missingSignal(link, step))) return 'incomplete';
  if (link.signals.some(low)) return 'weak';
  if (link.signals.some((s) => s.rssi < s.good)) return 'slight';
  return 'stable';
}

function needsReview(link: RfLink) {
  return !stable(link) || link.signals.some(low);
}

function goodAt(link: RfLink | undefined, step: number) {
  return stable(link) && link?.signals.some((s) => s.step === step && s.rssi >= s.good);
}

function assessSignal(peers: Map<string, RfLink>, network: RfNetwork) {
  const samples = new Map<
    number,
    { total: number; lowPeers: Map<string, number>; good: number }
  >();
  let complete = 0;
  for (const [id, link] of peers) {
    if (!stable(link)) continue;
    if (rfSignalState(link) !== 'incomplete') complete++;
    for (const signal of link.signals) {
      const { step, good } = signal;
      const group = samples.get(step) ?? {
        total: 0,
        lowPeers: new Map<string, number>(),
        good,
      };
      group.total++;
      if (low(signal)) group.lowPeers.set(id, signal.rssi);
      samples.set(step, group);
    }
  }
  const repeated = [...samples]
    .filter(([, s]) => s.lowPeers.size >= 2 && s.lowPeers.size * 2 > s.total)
    .sort(([a, x], [b, y]) => y.lowPeers.size - x.lowPeers.size || a - b);
  for (const [step, { total, lowPeers, good }] of repeated) {
    // The partners must also have a good two-way measurement with each other.
    const ids = [...lowPeers.keys()];
    const control = ids.some((p, i) =>
      ids.some((q, j) => i < j && goodAt(network.get(p)?.get(q), step))
    );
    if (control)
      return {
        status: 'weak',
        step,
        total,
        count: lowPeers.size,
        good,
        min: Math.min(...lowPeers.values()),
        max: Math.max(...lowPeers.values()),
      } as const;
  }
  return { status: complete >= 2 && !repeated.length ? 'normal' : 'unknown' } as const;
}

function stats(id: string, peers: Map<string, RfLink>) {
  const links = [...peers.values()];
  const normal = links.filter(stable).length;
  const failed = links.filter((l) => l.grade === 'abnormal').length;
  return { id, normal, failed, retest: links.length - normal - failed };
}

// A common failed placement and a successful control covering that placement
// are required. Swapping A/B or repeating a run cannot supply a third board.
function confirms(first: RfLink, second: RfLink, control: RfLink) {
  return (
    stable(control) &&
    first.failedSteps.some(
      (step) => second.failedSteps.includes(step) && control.steps.includes(step)
    )
  );
}

// Mixed loss with a proven control deserves priority, but is not enough
// to exclude a board from its partners' evidence.
function priorityReview(peers: Map<string, RfLink>, network: RfNetwork) {
  const links = [...peers];
  if (
    links.some(([, link]) => stable(link)) ||
    !links.some(([, link]) => link.grade === 'poor')
  )
    return false;
  const failed = links.filter(([, link]) => link.grade === 'abnormal');
  return failed.some(([a, first], i) =>
    failed.some(([b, second], j) => {
      const control = network.get(a)?.get(b);
      return i < j && !!control && confirms(first, second, control);
    })
  );
}

export function diagnoseRf(link: RfLink, history: RfNetwork, referenceB = false) {
  const { a, b } = link;
  // Include the displayed run exactly once, even if logging is unavailable.
  const peersA = new Map(history.get(a)).set(b, link);
  const peersB = new Map(history.get(b)).set(a, link);
  const network = new Map(history).set(a, peersA).set(b, peersB);
  const boardA = { ...stats(a, peersA), signal: assessSignal(peersA, network) };
  const boardB = { ...stats(b, peersB), signal: assessSignal(peersB, network) };
  const boards = [boardA, boardB];
  const third: ReturnType<typeof stats>[] = [];
  const weakThird: { id: string; step: number; count: number; total: number }[] = [];
  let suspect: 'A' | 'B' | undefined;
  let control: string | undefined;
  for (const [c, ac] of peersA) {
    const bc = peersB.get(c);
    if (!bc) continue;
    if (link.grade === 'abnormal') {
      if (boardA.failed === peersA.size && confirms(link, ac, bc)) {
        suspect = 'A';
        control = c;
      }
      if (boardB.failed === peersB.size && confirms(link, bc, ac)) {
        suspect = 'B';
        control = c;
      }
    } else if (confirms(ac, bc, link)) {
      // The good control may be measured last.
      const peers = history.get(c);
      if (peers && [...peers.values()].every((l) => l.grade === 'abnormal'))
        third.push(stats(c, peers));
    } else if (stable(link) && stable(ac) && stable(bc)) {
      const peers = network.get(c);
      if (!peers) continue;
      const signal = assessSignal(peers, network);
      if (
        signal.status === 'weak' &&
        goodAt(link, signal.step) &&
        [ac, bc].every((edge) =>
          edge.signals.some((s) => s.step === signal.step && low(s))
        )
      ) {
        weakThird.push({ id: c, ...signal });
      }
    }
  }
  // If the second test passed after the first failed, name the remaining pair.
  let followUp: { role: string; id: string } | undefined;
  if (stable(link) && !third.length) {
    for (const [peers, opposite, role] of [
      [peersA, peersB, 'B'],
      [peersB, peersA, 'A'],
    ] as const) {
      const candidate = [...peers].find(
        ([id, other]) =>
          other.grade === 'abnormal' && !opposite.has(id) && history.get(id)?.size === 1
      );
      if (candidate) {
        followUp = { role, id: candidate[0] };
        break;
      }
    }
  }
  let signalNext: { role: string; id: string } | undefined;
  if (
    stable(link) &&
    !third.length &&
    !weakThird.length &&
    !followUp &&
    !boards.some((board) => board.signal.status === 'weak')
  ) {
    for (const [peers, opposite, role] of [
      [peersA, peersB, 'B'],
      [peersB, peersA, 'A'],
    ] as const) {
      for (const [id, other] of peers) {
        if (id === a || id === b || opposite.has(id) || !stable(other)) continue;
        if (
          link.signals.some((s) =>
            other.signals.some((t) => s.step === t.step && (low(s) || low(t)))
          )
        ) {
          signalNext = { role, id };
          break;
        }
      }
      if (signalNext) break;
    }
  }
  const evidence = { boards, third, suspect, control, followUp, weakThird, signalNext };
  if (stable(link)) return { ...evidence, result: rfSignalState(link) } as const;
  if (link.grade !== 'abnormal') return { ...evidence, result: 'retest' } as const;
  if (suspect) return { ...evidence, result: 'suspect' } as const;
  if (referenceB && !boardA.normal && boardB.failed === 1)
    return { ...evidence, result: 'reference' } as const;

  // Recommend the missing edge, preferring a control for two failed links.
  for (const grade of ['abnormal', 'normal']) {
    for (const [peers, opposite, role] of [
      [peersA, peersB, 'B'],
      [peersB, peersA, 'A'],
    ] as const) {
      for (const [id, other] of peers) {
        if (id === a || id === b || opposite.has(id)) continue;
        if (grade === 'normal' ? stable(other) : other.grade === grade)
          return { ...evidence, result: 'next', role, id } as const;
      }
    }
  }
  if (peersA.size > 1 || peersB.size > 1)
    return { ...evidence, result: 'mixed' } as const;
  return { ...evidence, result: 'unknown' } as const;
}

export type RfReview = 'accepted' | 'excluded' | 'pending';

export function reviewedNetwork(rows: readonly { review?: RfReview; link?: RfLink }[]) {
  // Filter before deduplication: a rejected retest must not replace a good record.
  return rfNetwork(rows.map((r) => (r.review === 'accepted' ? r.link : undefined)));
}

// The server returns newest first. Prefer the result that actually counts,
// then one that can still be confirmed, then a record for context only.
export function rfPairStatus<
  T extends {
    entry: { serialA: unknown; serialB: unknown };
    review?: RfReview;
    link?: RfLink;
  },
>(
  rows: readonly T[],
  serialA: unknown,
  serialB: unknown
): { status: 'accepted' | 'pending' | 'needed'; row?: T } | undefined {
  const a = rfSerial(serialA);
  const b = rfSerial(serialB);
  if (!a || !b || a === b) return;
  let pending: T | undefined;
  let latest: T | undefined;
  for (const row of rows) {
    const x = rfSerial(row.entry.serialA);
    const y = rfSerial(row.entry.serialB);
    if (!((a === x && b === y) || (a === y && b === x))) continue;
    if (row.link && row.review === 'accepted') return { status: 'accepted', row };
    if (row.link && row.review === 'pending') pending ??= row;
    latest ??= row;
  }
  if (pending) return { status: 'pending', row: pending };
  return { status: 'needed', row: latest };
}

type NextTest = {
  reason:
    | 'connected'
    | 'first'
    | 'new'
    | 'control'
    | 'verify'
    | 'missing'
    | 'incomplete'
    | 'incomplete-six'
    | 'third'
    | 'repeat'
    | 'ask'
    | 'add'
    | 'done';
  a?: string;
  b?: string;
  other?: string;
  verifyLoss?: string;
  extraPose?: boolean;
  count: 3 | 6;
};

export function rfNeedsSix(next: NextTest) {
  return (
    next.reason === 'missing' || next.reason === 'incomplete-six' || !!next.extraPose
  );
}

function repeatLink(link: RfLink, verifyLoss?: string): NextTest {
  const issues = [
    ...link.unstableSteps,
    ...link.signals.filter(low).map((s) => s.step),
  ];
  return {
    reason: 'repeat',
    a: link.a,
    b: link.b,
    count: 3,
    ...(verifyLoss && { verifyLoss }),
    ...(issues.length > 0 &&
      !issues.some((step) => screeningSteps.includes(step)) && { extraPose: true }),
  };
}

// The planner picks an unordered pair. Preserve the retained board's role
// even while its new partner is still missing or the USB ports change.
export function orderRfTest(
  next: NextTest,
  previous: { a: string; b: string }
): NextTest {
  if ((next.a && next.a === previous.b) || (next.b && next.b === previous.a))
    return { ...next, a: next.b, b: next.a };
  return next;
}

type RfUsbBoard = { port: string; serial?: string; testFirmware?: boolean };

// Manual testing follows the two live USB devices, never a suggested pair.
// Reserve both previous roles first so enumeration order cannot swap A and B.
export function rfManualPorts<T extends RfUsbBoard>(
  detected: readonly T[],
  selection: { a: string; b: string }
) {
  // A stale USB row can share a COM number with its replacement. Neither
  // identity is safe to select until the next unambiguous device scan.
  const byPort = new Map<string, T>();
  const conflicts = new Set<string>();
  for (const board of detected) {
    const port = board.port.trim().toUpperCase();
    if (!port || conflicts.has(port)) continue;
    if (byPort.has(port)) {
      conflicts.add(port);
      byPort.delete(port);
    } else {
      byPort.set(port, board);
    }
  }
  const boards = [...byPort.values()];
  const candidates = boards.filter((board) => {
    const id = rfSerial(board.serial);
    return (
      board.testFirmware !== false &&
      id &&
      !boards.some((other) => other !== board && rfSerial(other.serial) === id)
    );
  });
  const slotKey = (board: T) =>
    candidates.includes(board)
      ? rfSerial(board.serial)
      : `${board.port}|${board.serial ?? ''}`;
  const selected = (key: string) => boards.find((board) => slotKey(board) === key);
  let a = selected(selection.a);
  let b = selected(selection.b);
  if (a && a === b) b = undefined;
  // Show an invalid board with its reason when it is the only replacement.
  // With extra devices, leave ambiguous slots for the operator to select.
  const pool = boards.length <= 2 ? boards : candidates;
  const free = pool.filter((board) => board !== a && board !== b);
  if (free.length <= Number(!a) + Number(!b)) {
    a ??= free.shift();
    b ??= free.shift();
  }
  return { a, b, boards, conflicts: [...conflicts], candidates, slotKey };
}

export function rfManualPortStatus(
  board: RfUsbBoard | undefined,
  candidates: readonly RfUsbBoard[],
  readingPort?: string,
  consoleState?: string
) {
  if (!board) return 'empty';
  if (board.port === readingPort) return 'reading';
  if (board.testFirmware === false) return 'firmware';
  if (!candidates.includes(board)) return 'identity';
  if (consoleState === 'opening' || consoleState === 'suspended') return 'busy';
  return 'present';
}

// The last run, the currently connected devices and the recommended pair can
// all differ. Only an exact match may satisfy a recommendation. A board still
// in the old slot is shown for context, never substituted into the request.
export function rfGuidePorts<T extends { port: string; serial?: string }>(
  next: NextTest,
  previous: { a: string; b: string },
  candidates: readonly T[]
) {
  const remaining = new Set(candidates);
  const take = (id?: string) => {
    if (!id) return;
    const board = candidates.find((b) => rfSerial(b.serial) === id);
    if (board && remaining.delete(board)) return board;
  };
  const slots = [next.a, next.b].map((id) => ({ id, current: take(id) }));
  slots[0].current ??= take(previous.a);
  slots[1].current ??= take(previous.b);
  const missing = slots.filter((slot) => !slot.current);
  if (missing.length === 1 && remaining.size === 1)
    missing[0].current = [...remaining][0];
  return slots.map(({ id, current }) => ({
    id,
    current,
    matched: !!current && rfSerial(current.serial) === id,
  }));
}

// Keep the recommendation fixed while USB devices come and go. Only the
// initial run has no history or specific target to protect.
export function nextRfRun(
  suggested: NextTest,
  previous: { a: string; b: string },
  connected: readonly string[]
): NextTest {
  const ids = connected.map(rfSerial);
  // The first comparison needs any third board. Either original board
  // can stay when the other is unplugged before the new one arrives.
  if (
    suggested.reason === 'third' &&
    !suggested.b &&
    ids.length === 1 &&
    ids[0] &&
    ids[0] === suggested.other
  ) {
    return orderRfTest({ ...suggested, a: ids[0], other: suggested.a }, previous);
  }
  if (
    suggested.reason === 'first' &&
    ids.length <= 2 &&
    ids.every(Boolean) &&
    new Set(ids).size === ids.length
  )
    return orderRfTest({ ...suggested, a: ids[0], b: ids[1] }, previous);
  return orderRfTest(suggested, previous);
}

// New means no accepted measurements. An unreviewed run cannot make
// a board a trusted partner, and a COM number never identifies the board.
export function rfGuidePlan(network: RfNetwork, previous: { a: string; b: string }) {
  return planRfTests(
    network,
    [previous.a, previous.b].filter((id) => network.has(id))
  );
}

export type RfSwapDecision = { key: string; usePair: boolean };

export function resolveRfRun(
  plan: ReturnType<typeof planRfTests>,
  previous: { a: string; b: string },
  connected: readonly string[],
  answer?: 'more' | 'only',
  decision?: RfSwapDecision
) {
  const suggested = plan.options && answer ? plan.options[answer] : plan.next;
  const next = nextRfRun(suggested, previous, connected);
  const original = { next, swap: undefined };
  const ids = connected.map(rfSerial);
  if (ids.length !== 2 || ids.some((id) => !id) || ids[0] === ids[1]) return original;
  const matches = (pair: { a?: string; b?: string }) =>
    !!pair.a && !!pair.b && ids.includes(pair.a) && ids.includes(pair.b);
  if (matches(next)) return original;
  const fresh = ids.filter((id) => !plan.boards.some((b) => b.id === id));
  if (!fresh.length && matches(previous)) return original;
  // An explicit request to add a board already answers the question when
  // the intended partner is still connected.
  if (
    answer === 'more' &&
    next.reason === 'add' &&
    fresh.length === 1 &&
    next.other &&
    ids.includes(next.other)
  ) {
    return {
      next: orderRfTest({ ...next, a: next.other, b: fresh[0] }, previous),
      swap: undefined,
    };
  }
  // Order the pair by retained role, independent of enumeration order.
  const [a, b] = [...ids].sort();
  const pair = orderRfTest(
    { reason: fresh.length ? 'new' : 'connected', a, b, count: 3 },
    previous
  );
  const inserted = ids.filter((id) => id !== previous.a && id !== previous.b);
  const key = JSON.stringify([previous.a, previous.b, next, a, b, [...fresh].sort()]);
  const usePair = decision?.key === key ? decision.usePair : undefined;
  return {
    next: usePair ? pair : next,
    swap: { key, usePair, fresh, inserted, pair },
  };
}

// Shorten labels only. An ambiguous suffix must never direct a physical swap.
export function rfBoardLabel(id: string, ids: readonly string[]) {
  const suffix = id.slice(-4);
  return ids.some((other) => other !== id && other.endsWith(suffix)) ? id : suffix;
}

// This is a verdict about the board's accepted history, not the latest run.
// A single link can describe a pair, but cannot identify the weaker endpoint.
function boardQuality(
  status: 'suspect' | 'weak' | 'check' | 'normal' | 'unknown',
  usable: RfLink[],
  checks: number,
  priority: boolean
) {
  if (status === 'suspect' || status === 'weak') return { label: status };
  if (priority) return { label: 'priority' } as const;
  if (!usable.length) return { label: 'unknown' } as const;
  const states = usable.map(rfSignalState);
  if (usable.length === 1) {
    const [pair] = usable;
    if (!stable(pair)) return { label: 'pair-loss' } as const;
    if (states[0] === 'incomplete') return { label: 'incomplete' } as const;
    if (states[0] === 'slight') return { label: 'pair-slight' } as const;
    if (states[0] === 'weak') return { label: 'pair-weak' } as const;
    return { label: checks ? 'pair-good' : 'unknown' } as const;
  }
  // A reference needs full, good measurements with at least two distinct
  // partners. Do not hide a disputed link behind two better ones.
  if (checks === usable.length) return { label: 'reference' } as const;
  const loss = usable.filter((link) => !stable(link)).length;
  if (loss) return { label: 'loss', count: loss } as const;
  const weak = states.filter((s) => s === 'weak').length;
  if (weak) return { label: 'recheck', count: weak } as const;
  if (states.includes('incomplete')) return { label: 'incomplete' } as const;
  const slight = states.filter((s) => s === 'slight').length;
  if (slight) return { label: 'slight', count: slight } as const;
  return { label: 'unknown' } as const;
}

// Rank matched placements only. A six-pose run still informs the full
// diagnosis, but the three extra orientations must not skew the comparison.
function rankRfBoards(network: RfNetwork, flagged: (id: string) => boolean) {
  const shared = screeningSteps;
  const scores = [...network].flatMap(([id, peers]) => {
    if (flagged(id) || peers.size < 2) return [];
    let comparable = 0;
    let stablePairs = 0;
    let goodPairs = 0;
    let sum = 0;
    for (const [partner, link] of peers) {
      if (flagged(partner)) continue;
      // A delivery failure is evidence, even with no RSSI. A successful
      // transfer without comparable signal readings is not a ranked sample.
      if (link.unstableSteps.some((step) => shared.includes(step))) {
        comparable++;
        continue;
      }
      if (shared.some((step) => missingSignal(link, step))) continue;
      comparable++;
      stablePairs++;
      const samples = link.signals.filter((s) => shared.includes(s.step));
      if (samples.every((s) => s.rssi >= s.good)) goodPairs++;
      for (const sample of samples) sum += sample.rssi;
    }
    if (comparable < 2) return [];
    return [
      {
        id,
        stable: stablePairs / comparable,
        good: goodPairs / comparable,
        signal: stablePairs
          ? Math.round((sum * 10) / (stablePairs * shared.length))
          : -Infinity,
      },
    ];
  });
  const ranks = new Map<string, { position: number; total: number; tied: boolean }>();
  if (scores.length < 2 || !scores.some((score) => score.stable > 0)) return ranks;
  type Score = (typeof scores)[number];
  const compare = (a: Score, b: Score) =>
    b.stable - a.stable ||
    b.good - a.good ||
    (b.signal === a.signal ? 0 : b.signal - a.signal);
  scores.sort(compare);
  let position = 1;
  scores.forEach((score, i) => {
    if (i && compare(scores[i - 1], score)) position = i + 1;
    const tied =
      position <= i || (i + 1 < scores.length && compare(score, scores[i + 1]) === 0);
    ranks.set(score.id, { position, total: scores.length, tied });
  });
  return ranks;
}

// Compare delivery before RSSI. Prefer an already connected pair only on ties.
function retestPriority(link: RfLink) {
  const deficit = Math.max(0, ...link.signals.map((s) => s.good - s.rssi));
  return [
    link.grade === 'abnormal' ? 2 : stable(link) ? 0 : 1,
    link.worstLoss,
    deficit,
  ];
}

// The suggestions below select measurements. Only diagnoseRf decides whether
// there is enough evidence to attribute a problem to a particular board.
export function planRfTests(network: RfNetwork, connected: readonly string[]) {
  const plugged = new Set(connected.map(rfSerial).filter(Boolean));
  const links = [
    ...new Set([...network.values()].flatMap((peers) => [...peers.values()])),
  ];
  const suspects = new Set<string>();
  const weak = new Set<string>();
  for (const link of links) {
    const info = diagnoseRf(link, network);
    if (info.suspect) suspects.add(info.suspect === 'A' ? link.a : link.b);
    for (const board of info.boards) {
      if (board.signal.status === 'weak') weak.add(board.id);
    }
  }
  const flagged = (id: string) => suspects.has(id) || weak.has(id);
  const ranks = rankRfBoards(network, flagged);
  const boards = [...network]
    .map(([id, peers]) => {
      const summary = stats(id, peers);
      const usable = [...peers].flatMap(([other, link]) =>
        flagged(other) ? [] : [link]
      );
      const checks = usable.filter(
        (link) => stable(link) && rfSignalState(link) === 'stable'
      ).length;
      const caution = usable.some(
        (link) => needsReview(link) || rfSignalState(link) === 'incomplete'
      );
      const status = suspects.has(id)
        ? 'suspect'
        : weak.has(id)
          ? 'weak'
          : usable.some((link) => !stable(link))
            ? 'check'
            : checks >= 2
              ? 'normal'
              : usable.length > checks
                ? 'check'
                : 'unknown';
      return {
        ...summary,
        status,
        checks,
        caution,
        usablePartners: usable.length,
        quality: boardQuality(status, usable, checks, priorityReview(peers, network)),
        rank: ranks.get(id),
        connected: plugged.has(id),
      };
    })
    .sort(
      (a, b) =>
        Number(b.connected) - Number(a.connected) ||
        b.checks - a.checks ||
        a.id.localeCompare(b.id)
    );
  const fresh = [...plugged].filter((id) => !network.has(id));
  const available = (a: string, b: string) =>
    Number(plugged.has(a)) + Number(plugged.has(b));
  function partnerForNewBoard(askFirst: boolean) {
    // Prefer a verified reference while planning. Once the operator plugs
    // a new board in, keep the chosen partner and show any caution on it.
    const retained = !askFirst && fresh.length === 1 && plugged.size === 2;
    return boards
      .filter(({ id }) => !flagged(id))
      .sort(
        (x, y) =>
          (retained ? Number(y.connected) - Number(x.connected) : 0) ||
          Number(y.quality.label === 'reference') -
            Number(x.quality.label === 'reference') ||
          (!askFirst ? Number(y.connected) - Number(x.connected) : 0) ||
          Number(y.normal > 0) - Number(x.normal > 0) ||
          Number(x.caution) - Number(y.caution) ||
          Number(y.status === 'normal') - Number(x.status === 'normal') ||
          (x.rank?.position ?? Infinity) - (y.rank?.position ?? Infinity) ||
          y.checks - x.checks ||
          Number(y.connected) - Number(x.connected) ||
          x.id.localeCompare(y.id)
      )[0];
  }
  const needsPartner = new Set(
    boards.filter((b) => b.usablePartners === 1).map((b) => b.id)
  );
  const needsCheck = new Set(
    boards.filter((b) => b.checks < 2 && b.quality.label === 'slight').map((b) => b.id)
  );
  const active = links
    .filter(({ a, b }) => !flagged(a) && !flagged(b))
    .sort((x, y) => {
      const [grade, loss, deficit] = retestPriority(x);
      const [otherGrade, otherLoss, otherDeficit] = retestPriority(y);
      return (
        otherGrade - grade ||
        otherLoss - loss ||
        otherDeficit - deficit ||
        available(y.a, y.b) - available(x.a, x.b)
      );
    });
  function suggest(): NextTest {
    if (!links.length || (fresh.length === 2 && plugged.size === 2))
      return { reason: 'first', a: fresh[0], b: fresh[1], count: 3 };

    // Lack of telemetry on a stable link is different from a radio outage.
    // Repeating three placements cannot recover a missing extra placement.
    for (const link of active) {
      if (!stable(link)) continue;
      const gaps = link.steps.filter((step) => missingSignal(link, step));
      if (gaps.length)
        return {
          reason: gaps.some((step) => !screeningSteps.includes(step))
            ? 'incomplete-six'
            : 'incomplete',
          a: link.a,
          b: link.b,
          count: 3,
        };
    }

    // AB and AC have a common endpoint. BC is the independent control even if
    // the first test failed and the most recent test was completely normal.
    // Finish the first two comparisons for a newly inserted board before
    // resuming unrelated controls. Marginal RSSI alone never forces a repeat.
    for (const priority of ['partner', 'problem', 'check']) {
      const controls: (NextTest & { a: string; b: string })[] = [];
      for (const edge of active) {
        if (priority === 'problem' && !needsReview(edge)) continue;
        for (const [center, a] of [
          [edge.a, edge.b],
          [edge.b, edge.a],
        ]) {
          const peers = network.get(center)!;
          for (const [b, other] of peers) {
            if (b === a || flagged(b)) continue;
            if (priority === 'partner' && !needsPartner.has(a) && !needsPartner.has(b))
              continue;
            if (priority === 'check' && !needsCheck.has(a) && !needsCheck.has(b))
              continue;
            const existing = network.get(a)?.get(b);
            // Check coverage before requesting the first control. A shared
            // failure outside 2/5/6 requires a manual six-placement test.
            const common = [
              ...edge.failedSteps.filter((step) => other.failedSteps.includes(step)),
              ...edge.signals
                .filter(
                  (s) =>
                    low(s) && other.signals.some((t) => t.step === s.step && low(t))
                )
                .map((s) => s.step),
            ];
            if (
              common.length &&
              !common.some((step) => (existing?.steps ?? screeningSteps).includes(step))
            ) {
              controls.push({ reason: 'missing', a, b, other: center, count: 3 });
              continue;
            }
            if (existing) continue;
            controls.push({
              reason: 'control',
              a,
              b,
              other: center,
              count: 3,
            });
          }
        }
      }
      if (controls.length) {
        // Once the operator connects a suggested pair, keep that recommendation.
        return controls.sort((x, y) => available(y.a, y.b) - available(x.a, x.b))[0];
      }
    }
    // Adding several boards through one partner can leave isolated boards
    // when that partner is later flagged. A shared partner may no longer exist.
    const usable = boards.filter(({ id }) => !flagged(id));
    for (const board of usable) {
      // One good pair and one poor pair are tied. Prefer another independent
      // comparison over repeating either of those measurements.
      const split = board.usablePartners === 2 && board.checks === 1;
      if (board.usablePartners >= 2 && !split) continue;
      const partner = usable.find(
        ({ id }) => id !== board.id && !network.get(board.id)?.has(id)
      );
      if (partner) return { reason: 'verify', a: board.id, b: partner.id, count: 3 };
    }
    // Finish cross-checking an added board before asking for yet another one.
    // Recheck the less severe link that prevents attribution rather than
    // repeatedly confirming the same two severe failures.
    for (const board of usable) {
      if (board.quality.label !== 'priority') continue;
      const mixed = active.find(
        (edge) => edge.grade === 'poor' && (edge.a === board.id || edge.b === board.id)
      );
      if (mixed) return repeatLink(mixed, board.id);
    }
    for (const edge of active) {
      const { a, b } = edge;
      const single = network.get(a)?.size === 1 && network.get(b)?.size === 1;
      if (needsReview(edge) && !single) return repeatLink(edge);
      if (single) {
        const keep = plugged.has(b) && !plugged.has(a) ? b : a;
        const third =
          fresh[0] ??
          boards.find(
            (board) =>
              board.id !== a && board.id !== b && !flagged(board.id) && board.checks > 0
          )?.id;
        return {
          reason: 'third',
          a: keep,
          b: third,
          other: keep === a ? b : a,
          count: 3,
        };
      }
    }
    if (fresh.length === 1 && plugged.size <= 2) {
      const partner = partnerForNewBoard(false);
      return { reason: 'new', a: fresh[0], b: partner?.id, count: 3 };
    }
    return { reason: 'done', count: 3 };
  }
  const next = suggest();
  const result = {
    boards,
    pairs: links.length,
    hasReference: boards.some((b) => b.quality.label === 'reference'),
    needsControl: boards.some((b) => !flagged(b.id) && b.usablePartners < 2),
  };
  // Offer a detour between runs without discarding the unfinished comparison.
  // Only the inconclusive retest needs an answer before the user can proceed.
  const askFirst = next.reason === 'repeat';
  if (
    boards.length >= 3 &&
    (askFirst ||
      next.reason === 'control' ||
      next.reason === 'verify' ||
      next.reason === 'missing' ||
      next.reason === 'incomplete' ||
      next.reason === 'incomplete-six' ||
      next.reason === 'done')
  ) {
    const partner = partnerForNewBoard(askFirst);
    if (partner) {
      const more: NextTest = {
        reason: 'add',
        a: partner.id,
        b: fresh.length === 1 ? fresh[0] : undefined,
        other: partner.id,
        count: 3,
      };
      const ask: NextTest = { reason: 'ask', count: 3 };
      return {
        ...result,
        next: more.b && (askFirst || plugged.size === 2) ? more : askFirst ? ask : next,
        options: {
          more,
          only: next,
          key: JSON.stringify(boards.map((b) => b.id).sort()),
        },
      };
    }
  }
  return { ...result, next, options: undefined };
}
