// Run with Node 24: node --test gui/scripts/rf-diagnosis.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diagnoseRf,
  nextRfRun,
  orderRfTest,
  planRfTests,
  resolveRfRun,
  reviewedNetwork,
  rfBoardLabel,
  rfGuidePlan,
  rfGuidePorts,
  rfLink,
  rfManualPorts,
  rfManualPortStatus,
  rfPairStatus,
  rfNeedsSix,
  rfNetwork,
  rfSignalState,
} from '../src/diagnostics/ui/rf-diagnosis.ts';

function link(a, b, overall = 'abnormal', failed = 5, steps = [2, 5, 6]) {
  return rfLink(a, b, {
    overall,
    steps,
    signals: [],
    failedSteps: overall === 'abnormal' ? [failed] : [],
    unstableSteps: ['poor', 'abnormal'].includes(overall) ? [failed] : [],
  });
}

const ab = link('A1', 'B2');
const ac = link('A1', 'C3');
const bc = link('B2', 'C3', 'good');

test('pair notices match both full serials in either order, independently of COM numbers', () => {
  const row = {
    entry: { serialA: '0011ABCD', serialB: '0022ABCD', portA: 'COM28', portB: 'COM35' },
    link: link('0011ABCD', '0022ABCD'),
    review: 'accepted',
  };
  assert.deepEqual(rfPairStatus([row], '0022abcd', ' 0011ABCD '), { status: 'accepted', row });
  for (const other of [undefined, 'MI_00', 'COM35', '0011ABCD'])
    assert.equal(rfPairStatus([row], '0011ABCD', other), undefined);
  for (const other of ['0033ABCD', 'ABCD'])
    assert.deepEqual(rfPairStatus([row], '0011ABCD', other), { status: 'needed', row: undefined });
});

test('the notice follows the accepted comparison after a retest, undo or removal', () => {
  const entry = { serialA: ab.a, serialB: ab.b };
  const accepted = { entry, link: ab, review: 'accepted' };
  const newer = { entry, link: link(ab.a, ab.b, 'good'), review: 'accepted' };
  const pending = { ...newer, review: 'pending' };
  const excluded = { ...newer, review: 'excluded' };
  const stopped = { entry };
  const find = (...rows) => rfPairStatus(rows, ab.b, ab.a);
  assert.deepEqual(find(newer, accepted), { status: 'accepted', row: newer });
  assert.deepEqual(find(stopped, excluded, pending, accepted), { status: 'accepted', row: accepted });
  assert.deepEqual(find(stopped, excluded, pending), { status: 'pending', row: pending });
  assert.deepEqual(find(excluded), { status: 'needed', row: excluded });
  assert.deepEqual(find(stopped), { status: 'needed', row: stopped });
  assert.deepEqual(find(), { status: 'needed', row: undefined });
});

test('an incomplete run cannot count as a confirmed or pending result', () => {
  const entry = { serialA: ab.a, serialB: ab.b };
  for (const review of ['pending', 'accepted']) {
    const row = { entry, review };
    assert.deepEqual(rfPairStatus([row], ab.a, ab.b), { status: 'needed', row });
  }
});

test('manual retest keeps the retained role and follows the new serial, including COM reuse', () => {
  const a = { port: 'COM28', serial: 'A1' };
  const b = { port: 'COM35', serial: 'b2' };
  const pair = (boards) => {
    const slots = rfManualPorts(boards, ab);
    return [slots.a, slots.b];
  };
  assert.deepEqual(pair([]), [undefined, undefined]);
  assert.deepEqual(pair([b]), [undefined, b]);
  assert.deepEqual(pair([a]), [a, undefined]);
  assert.deepEqual(pair([b, a]), [a, b]);
  const moved = { ...b, port: 'COM78' };
  for (const port of ['COM28', 'COM35', 'COM63']) {
    const c = { port, serial: 'C3' };
    assert.deepEqual(pair([moved, c]), [c, moved]);
    assert.deepEqual(pair([c, moved]), [c, moved]);
  }
  const replacement = { port: 'COM35', serial: 'C3' };
  assert.deepEqual(pair([replacement, a]), [a, replacement]);
  assert.deepEqual([ab.a, ab.b], ['A1', 'B2']);
});

test('manual retest leaves competing replacements unselected and ignores known non-test firmware', () => {
  const a = { port: 'COM28', serial: 'A1' };
  const c = { port: 'COM35', serial: 'C3' };
  const d = { port: 'COM80', serial: 'D4' };
  const extra = rfManualPorts([d, a, c], ab);
  assert.equal(extra.a, a);
  assert.equal(extra.b, undefined);
  assert.equal(rfManualPorts([d, a, c], ac).b, c);
  const tracker = { ...d, testFirmware: false };
  assert.equal(rfManualPorts([tracker, a, c], ab).b, c);
  const wrong = rfManualPorts([a, tracker], ab);
  assert.equal(rfManualPortStatus(wrong.b, wrong.candidates), 'firmware');
});

test('a conflicting COM port is never selectable in manual or smart mode, even after a swap', () => {
  const a = { port: 'COM3', serial: 'A1' };
  const b = { port: 'COM3', serial: 'B2' };
  const c = { port: 'COM6', serial: 'C3' };
  const d = { port: 'COM9', serial: 'D4' };
  for (const selection of [{ a: '', b: '' }, ab, { a: 'B2', b: 'A1' }]) {
    for (const conflict of [b, { ...b, port: ' com3 ' }, { ...b, testFirmware: false }]) {
      const blocked = rfManualPorts([a, conflict], selection);
      assert.deepEqual(blocked.conflicts, ['COM3']);
      assert.deepEqual(blocked.boards, []);
      assert.deepEqual(blocked.candidates, []);
      assert.equal(blocked.a, undefined);
      assert.equal(blocked.b, undefined);
    }
  }
  const other = rfManualPorts([a, b, d, c], ac);
  assert.deepEqual(other.boards, [d, c]);
  assert.deepEqual(other.candidates, [d, c]);
  assert.equal(other.b, c);
  const recovered = rfManualPorts([c, a], ac);
  assert.deepEqual(recovered.conflicts, []);
  assert.equal(recovered.a, a);
  assert.equal(recovered.b, c);
});

test('manual retest reports missing, ambiguous and temporarily busy USB ports', () => {
  const a = { port: 'COM28', serial: 'A1' };
  const b = { port: 'COM35', serial: 'B2' };
  const { candidates } = rfManualPorts([a, b], ab);
  assert.equal(rfManualPortStatus(undefined, candidates), 'empty');
  assert.equal(rfManualPortStatus(a, candidates, a.port), 'reading');
  assert.equal(rfManualPortStatus(b, candidates, a.port), 'present');
  for (const state of ['opening', 'suspended'])
    assert.equal(rfManualPortStatus(b, candidates, undefined, state), 'busy');
  for (const serial of [undefined, 'MI_00', 'a1']) {
    const slots = rfManualPorts([a, { ...b, serial }], ab);
    assert.equal(rfManualPortStatus(slots.b, slots.candidates), 'identity');
  }
});

test('guide distinguishes the plugged-in partner from the next target, even on the same port', () => {
  const a = { serial: 'A1', port: 'COM85' };
  const b = { serial: 'B2', port: 'COM28' };
  const next = { reason: 'control', a: 'A1', b: 'C3', other: 'B2', count: 3 };
  const slots = (boards) => rfGuidePorts(next, ab, boards);
  assert.deepEqual(slots([b, a]), [
    { id: 'A1', current: a, matched: true },
    { id: 'C3', current: b, matched: false },
  ]);
  assert.deepEqual(slots([a])[1], { id: 'C3', current: undefined, matched: false });
  for (const port of ['COM28', 'COM76']) {
    const c = { serial: 'c3', port };
    assert.deepEqual(slots([c, a])[1], { id: 'C3', current: c, matched: true });
  }
});

test('guide reserves matching ports before filling old slots and avoids guessing among extra boards', () => {
  const a = { serial: 'A1', port: 'COM1' };
  const b = { serial: 'B2', port: 'COM2' };
  const c = { serial: 'C3', port: 'COM3' };
  const d = { serial: 'D4', port: 'COM4' };
  const target = { reason: 'control', a: 'C3', b: 'A1', count: 3 };
  assert.deepEqual(rfGuidePorts(target, ab, [a, b]), [
    { id: 'C3', current: b, matched: false },
    { id: 'A1', current: a, matched: true },
  ]);
  assert.equal(rfGuidePorts(target, ab, [a, b, d])[0].current, undefined);
  assert.deepEqual(rfGuidePorts(target, ab, [d, a, c, b]).map((slot) => slot.current), [c, a]);
});

test('one bad link cannot identify a board, including reversed repeats', () => {
  const history = rfNetwork([ab, link('b2', 'a1'), ab]);
  const result = diagnoseRf(ab, history);
  assert.equal(result.result, 'unknown');
  assert.deepEqual(
    result.boards.map((b) => b.failed),
    [1, 1]
  );
  assert.equal(diagnoseRf(ab, history, true).result, 'reference');
  assert.equal(diagnoseRf(ab, history, true).suspect, undefined);
});

test('the next test closes the missing edge after two bad links or a pass', () => {
  const result = diagnoseRf(ac, rfNetwork([ab]));
  assert.equal(result.result, 'next');
  assert.equal(result.role, 'B');
  assert.equal(result.id, 'B2');
  assert.deepEqual(diagnoseRf(bc, rfNetwork([ab])).followUp, {
    role: 'B',
    id: 'A1',
  });
  const other = diagnoseRf(ac, rfNetwork([bc]));
  assert.equal(other.role, 'A');
  assert.equal(other.id, 'B2');
});

test('all completion orders identify the same serial, regardless of A/B roles', () => {
  const history = rfNetwork([ab, ac, bc]);
  assert.equal(diagnoseRf(ab, history).suspect, 'A');
  assert.equal(diagnoseRf(ac, history).suspect, 'A');
  assert.equal(diagnoseRf(link('B2', 'A1'), history, true).suspect, 'B');
  const control = diagnoseRf(controlBC, history);
  assert.equal(control.result, 'stable');
  assert.deepEqual(
    control.third.map(({ id }) => id),
    ['A1']
  );
});

test('a new valid retest supersedes both orientations, removal changes the outcome', () => {
  const latest = link('C3', 'A1', 'excellent');
  const history = rfNetwork([undefined, latest, ac, bc, ab]);
  assert.equal(history.get('A1').get('C3'), latest);
  assert.equal(diagnoseRf(ab, history).suspect, undefined);
  assert.equal(diagnoseRf(ab, rfNetwork([bc, ac])).suspect, 'A');
  assert.equal(diagnoseRf(ab, rfNetwork([ac])).suspect, undefined);
});

test('inconsistent failures, missing control placements and conflicting links do not convict', () => {
  const six = [1, 2, 3, 4, 5, 6];
  const ab6 = link('A1', 'B2', 'abnormal', 4, six);
  const ac6 = link('A1', 'C3', 'abnormal', 4, six);
  assert.equal(diagnoseRf(ab, rfNetwork([ac6, bc])).suspect, undefined);
  assert.equal(diagnoseRf(ab6, rfNetwork([ac6, bc])).suspect, undefined);
  assert.equal(
    diagnoseRf(ab, rfNetwork([ac, bc, link('A1', 'D4', 'good')])).suspect,
    undefined
  );
  assert.equal(
    diagnoseRf(ab, rfNetwork([ac, link('B2', 'C3')])).suspect,
    undefined
  );
  assert.equal(
    diagnoseRf(bc, rfNetwork([ac, ab, link('A1', 'D4', 'good')])).third.length,
    0
  );
});

test('weak RSSI and moderate loss alone never trigger a board fault', () => {
  const history = rfNetwork([ab, ac]);
  assert.equal(diagnoseRf(lowAB, new Map()).result, 'weak');
  assert.equal(diagnoseRf(link('A1', 'B2', 'poor'), history).result, 'retest');
  assert.equal(diagnoseRf(link('B2', 'C3', 'poor'), history).third.length, 0);
});

test('unknown IDs, ports, duplicate IDs and incomplete results are excluded', () => {
  for (const bad of [
    null,
    undefined,
    '  ',
    'A1',
    ' a1 ',
    'MI_00',
    'COM23',
    '000000',
    'unknown',
  ]) {
    assert.equal(link('A1', bad), undefined);
  }
  assert.equal(
    rfLink('A1', 'B2', {
      steps: [],
      failedSteps: [],
      signals: [],
    }),
    undefined
  );
  assert.equal(rfNetwork([link('0123ABCD', '4567ABCD')]).size, 2);
});

function measured(a, b, rssi, pose = 2, steps = [2, 5, 6]) {
  const floors = [-39, -20, -29, -60, -58, -57];
  const signals = steps.map((step) => ({
    step,
    good: floors[step - 1],
    rssi: step === pose ? rssi : floors[step - 1],
  }));
  return {
    ...link(a, b, 'good', undefined, steps),
    signals,
  };
}

const full = [1, 2, 3, 4, 5, 6];
const lowAB = measured('A1', 'B2', -23);
const lowAC = measured('A1', 'C3', -28, 2, full);
const controlBC = measured('B2', 'C3', -20);

test('continue follows a hot swap and never restarts the previous pair while waiting for a third board', () => {
  const previous = measured('A1', 'B2', -18);
  const graph = rfNetwork([previous]);
  for (const plugged of [[], ['A1'], ['B2'], ['B2', 'A1'], ['A1', 'B2']]) {
    const suggested = planRfTests(graph, plugged).next;
    const next = nextRfRun(suggested, previous, plugged);
    assert.equal(next.reason, 'third');
    assert.deepEqual([next.a, next.b], plugged.length === 1 && plugged[0] === 'B2'
      ? [undefined, 'B2'] : ['A1', undefined]);
  }
  for (const keep of ['A1', 'B2']) {
    const plugged = ['C3', keep];
    const suggested = planRfTests(graph, plugged).next;
    const next = nextRfRun(suggested, previous, plugged);
    assert.deepEqual([next.a, next.b, next.count], keep === 'A1'
      ? ['A1', 'C3', 3] : ['C3', 'B2', 3]);
  }
});

test('a retained B stays on the right across a new partner, a control and a reversed retest', () => {
  const original = measured('A1', 'B2', -21);
  const second = measured('B2', 'C3', -21);
  const graph = rfNetwork([second, original]);
  for (const ports of [['B2', 'C3'], ['C3'], ['C3', 'A1'], ['A1', 'C3']]) {
    const control = nextRfRun(planRfTests(graph, ports).next, second, ports);
    assert.deepEqual(control, { reason: 'control', a: 'A1', b: 'C3', other: 'B2', count: 3 });
  }
  const repeat = { reason: 'repeat', a: 'C3', b: 'B2', count: 6 };
  assert.deepEqual(nextRfRun(repeat, second, ['C3', 'B2']),
    { ...repeat, a: 'B2', b: 'C3' });
  assert.equal(repeat.a, 'C3');
  const pending = { reason: 'third', a: 'B2', b: undefined, other: 'A1', count: 3 };
  assert.deepEqual(orderRfTest(pending, original), { ...pending, a: undefined, b: 'B2' });
  assert.deepEqual([second.a, second.b], ['B2', 'C3']);
});

test('an unexpected board never silently replaces the target, including in manual screening', () => {
  const previous = measured('A1','B2',-18);
  const plan = rfGuidePlan(rfNetwork([previous, measured('A1','C3',-18), measured('A1','D4',-18)]), previous);
  const { next } = resolveRfRun(plan,previous,['A1','B2']);
  assert.equal(next.reason,'control');
  assert.equal(next.b,'B2');
  const other = next.a === 'C3' ? 'D4' : 'C3';
  for (const connected of [[], ['A1'], ['A1','A1'], ['MI_00','C3'], ['A1','B2','C3'], ['A1','B2'], ['B2',next.a]]) {
    assert.deepEqual(resolveRfRun(plan,previous,connected),{next,swap:undefined});
  }
  const plugged = ['b2',other];
  const offer = resolveRfRun(plan,previous,plugged);
  assert.deepEqual(offer.next,next);
  assert.deepEqual(offer.swap.fresh,[]);
  assert.deepEqual(offer.swap.inserted,[other]);
  const key = offer.swap.key;
  const choice = (ports,usePair) => resolveRfRun(plan,previous,ports,undefined,{key,usePair});
  assert.deepEqual(choice(plugged,false).next,next);
  assert.deepEqual(choice([...plugged].reverse(),true).next,{reason:'connected',a:other,b:'B2',count:3});
  assert.deepEqual(choice(['B2',next.a],true).next,next);
  assert.equal(choice(['B2','N5'],true).swap.usePair,undefined);
  assert.deepEqual(choice(['B2'],true).next,next);
});

test('a new board needs a decision unless the user already requested it', () => {
  const previous = measured('A1','B2',-18);
  const graph = reviewedNetwork([
    {link:previous,review:'accepted'},
    {link:measured('A1','N5',-18),review:'pending'},
    {link:measured('A1','N6',-18),review:'excluded'},
  ]);
  const plan = rfGuidePlan(graph,previous);
  assert.equal(resolveRfRun(plan, previous, ['B2']).next.b, 'B2');
  for (const fresh of ['N5','N6']) {
    const offer = resolveRfRun(plan,previous,[fresh,'B2']);
    assert.equal(offer.next.reason,'third');
    assert.deepEqual(offer.swap.fresh,[fresh]);
    const decision={key:offer.swap.key,usePair:true};
    const accepted = resolveRfRun(plan,previous,['B2',fresh],undefined,decision);
    assert.deepEqual(accepted.next,{reason:'new',a:fresh,b:'B2',count:3});
    assert.equal(graph.size,2);
    assert.equal(plan.pairs,1);
    assert.equal(resolveRfRun(plan,previous,['B2','X9'],undefined,decision).swap.usePair,undefined);
  }
  const triangle=rfGuidePlan(rfNetwork([previous,controlBC,measured('A1','C3',-18)]),previous);
  const partner=triangle.options.more.a;
  const connected=[partner,'N5'];
  const direct=resolveRfRun(triangle,previous,connected,'more');
  assert.equal(direct.swap,undefined);
  assert.equal(direct.next.reason,'add');
  assert.deepEqual([direct.next.a,direct.next.b].sort(),[...connected].sort());
  assert.equal(resolveRfRun(triangle,previous,connected).swap.usePair,undefined);
});

test('the first run needs two clear identities, and matching never depends on short labels', () => {
  const previous = {a:'', b:''};
  const plan = rfGuidePlan(new Map(),previous);
  const ids=['0000ABCD','1111ABCD'];
  assert.equal(rfBoardLabel(ids[0],ids),ids[0]);
  assert.equal(rfBoardLabel('11119999',ids),'9999');
  assert.deepEqual(resolveRfRun(plan,previous,ids).next,{reason:'first',a:ids[0],b:ids[1],count:3});
  for (const bad of [[...ids,'3333'], ['COM2',ids[1]], [ids[0],ids[0]]]) {
    const result = resolveRfRun(plan,previous,bad);
    assert.equal(result.next.b,undefined);
    assert.equal(result.swap,undefined);
  }
});

function boardReports(links) {
  const plan = planRfTests(rfNetwork(links), []);
  return Object.fromEntries(plan.boards.map((board) => [board.id, board]));
}

test('one accepted partner describes the pair only, even after swapping or retesting', () => {
  for (const [pair, label] of [
    [measured('A1', 'B2', -18), 'pair-good'],
    [lowAB, 'pair-weak'],
    [ab, 'pair-loss'],
  ]) {
    const boards = boardReports([pair, measured('b2', 'a1', -16)]);
    for (const board of Object.values(boards)) {
      assert.equal(board.quality.label, label);
      assert.equal(board.rank, undefined);
    }
  }
  const star = boardReports([measured('A1', 'B2', -18), measured('A1', 'C3', -17)]);
  assert.equal(star.A1.quality.label, 'reference');
  assert.equal(star.A1.rank, undefined);
  assert.equal(boardReports([bc, link('A1', 'B2', 'good')]).B2.quality.label, 'incomplete');
});

test('adoption, withdrawal and deletion update the verdict and ranking by full serial', () => {
  const old = measured('A1', 'B2', -18);
  const other = measured('A1', 'C3', -16);
  const rows = [lowAB, old, other, controlBC].map((link) => ({ link, review: 'accepted' }));
  const getA = () => planRfTests(reviewedNetwork(rows), ['B2', 'A1'])
    .boards.find((b) => b.id === 'A1');
  assert.deepEqual(getA().quality, { label: 'recheck', count: 1 });
  assert.equal(getA().rank.position, 2);
  for (const review of ['pending', 'excluded']) {
    rows[0].review = review;
    assert.equal(getA().quality.label, 'reference');
    assert.deepEqual(getA().rank, { position: 1, total: 3, tied: false });
  }
  rows[0].review = 'accepted';
  assert.equal(getA().quality.label, 'recheck');
  rows.shift();
  assert.equal(getA().quality.label, 'reference');
  rows.shift();
  assert.equal(getA().rank, undefined);
  assert.equal(getA().quality.label, 'pair-good');
});

test('ranking uses the three shared poses, but a weak extra pose blocks reference status', () => {
  const extra = measured('A1', 'B2', -49, 1, full);
  const same = measured('A1', 'C3', -20);
  const tied = boardReports([extra, same, controlBC]);
  for (const board of Object.values(tied))
    assert.deepEqual(board.rank, { position: 1, total: 3, tied: true });
  assert.equal(tied.A1.quality.label, 'recheck');
  assert.equal(tied.C3.quality.label, 'reference');
  const bad = boardReports([lowAB, lowAC, controlBC]);
  assert.equal(bad.A1.quality.label, 'weak');
  assert.ok(Object.values(bad).every((board) => board.rank === undefined));
  assert.notEqual(bad.B2.quality.label, 'reference');
});

test('repeated weak results cannot earn first place, even with the strongest average', () => {
  // Each placement uses the weaker of the two directions. Newest run first.
  const pair = (a, b, values) => {
    const result = measured(a, b, values[0]);
    result.signals.forEach((sample, i) => { sample.rssi = values[i]; });
    return result;
  };
  const xz = pair('X', 'Z', [-18.125, -65, -47.125]);
  const xy = pair('X', 'Y', [-18, -61.625, -49]);
  const yz = pair('Y', 'Z', [-18, -54, -59.625]);
  const old = pair('Z', 'X', [-18.375, -57.375, -49.875]);
  const wz = pair('W', 'Z', [-18.125, -61.625, -51.75]);
  const triangle = [yz, xz, xy, old];
  for (const set of [triangle, [wz, ...triangle]]) {
    const reports = boardReports(set);
    assert.equal(reports.X.quality.label, 'weak');
    assert.ok(Object.values(reports).every((board) => board.rank === undefined));
  }
  const more = boardReports([measured('Y', 'W', -18), wz, ...triangle]);
  assert.equal(more.X.rank, undefined);
  for (const id of ['Y', 'Z', 'W']) assert.equal(more[id].rank.total, 3);
  // A good retest replaces the disputed result and restores X's eligibility.
  const restored = boardReports([old, ...triangle]);
  assert.notEqual(restored.X.quality.label, 'weak');
  assert.equal(restored.X.rank.total, 3);
});

test('delivery precedes signal and a silent board does not erase its partners’ ranking', () => {
  const results = boardReports([
    ab, ac, link('A1', 'D4'), controlBC,
    measured('B2', 'D4', -16), measured('C3', 'D4', -18),
  ]);
  assert.equal(results.A1.quality.label, 'suspect');
  assert.equal(results.A1.rank, undefined);
  assert.deepEqual(['D4', 'B2', 'C3'].map((id) => results[id].rank.position), [1, 2, 3]);
  assert.equal(results.D4.rank.total, 3);
  assert.equal(results.B2.quality.label, 'reference');
  const first = measured('A1', 'B2', -17);
  const tied = boardReports([first, measured('A1', 'C3', -22), measured('B2', 'C3', -22)]);
  assert.deepEqual(tied.A1.rank, { position: 1, total: 3, tied: true });
  assert.equal(tied.C3.rank.position, 3);
});

test('smart RF uses only reviewed runs, then selects the latest accepted run per pair', () => {
  const newer = measured('B2', 'A1', -18);
  const rows = [
    { link: newer, review: 'pending' },
    { link: newer, review: 'excluded' },
    { link: ab, review: 'accepted' },
    { link: ac },
    { review: 'accepted' },
  ];
  const initial = reviewedNetwork(rows);
  assert.equal(initial.size, 2);
  assert.equal(initial.get('A1').get('B2'), ab);
  rows[0].review = 'accepted';
  assert.equal(reviewedNetwork(rows).get('A1').get('B2'), newer);
  rows[0].review = 'excluded';
  assert.equal(reviewedNetwork(rows).get('A1').get('B2'), ab);
  rows.pop();
  rows.splice(2, 1);
  assert.equal(reviewedNetwork(rows).size, 0);
});

test('smart RF proposes a third board then the missing pair without blaming one board early', () => {
  const begin = planRfTests(new Map(), ['COM9', 'a1', 'A1', 'B2']);
  assert.deepEqual(begin.next, { reason: 'first', a: 'A1', b: 'B2', count: 3 });
  const first = planRfTests(rfNetwork([ab]), ['A1', 'B2']);
  assert.equal(first.next.reason, 'third');
  assert.equal(first.next.b, undefined);
  assert.equal(first.boards.some((b) => b.status === 'suspect'), false);
  const swapped = planRfTests(rfNetwork([ab]), ['B2', 'C3']);
  assert.deepEqual([swapped.next.a, swapped.next.b], ['B2', 'C3']);
  for (const second of [ac, measured('C3', 'A1', -17)]) {
    const next = planRfTests(rfNetwork([second, ab]), ['A1', 'C3']).next;
    assert.equal(next.reason, 'control');
    assert.deepEqual([next.a, next.b].sort(), ['B2', 'C3']);
  }
  const confirmed = planRfTests(rfNetwork([controlBC, ac, ab]), ['B2', 'C3']);
  assert.equal(confirmed.pairs, 3);
  assert.deepEqual(confirmed.boards.filter((b) => b.status === 'suspect').map((b) => b.id), ['A1']);
  assert.equal(confirmed.next.reason, 'done');
  assert.equal(confirmed.needsControl, true);
  assert.equal(confirmed.hasReference, false);
  assert.equal(confirmed.boards.find(b => b.id === 'B2').rank, undefined);
});

test('smart RF flags missing poses without promoting a screening run to six placements', () => {
  const uncovered = planRfTests(rfNetwork([
    link('A1', 'B2', 'abnormal', 4, full), link('A1', 'C3', 'abnormal', 4, full), controlBC,
  ]), []);
  assert.equal(uncovered.next.reason, 'missing');
  assert.deepEqual([uncovered.next.a, uncovered.next.b].sort(), ['B2', 'C3']);
  assert.equal(uncovered.next.count, 3);
  const pair = planRfTests(rfNetwork([lowAB, lowAC]), []);
  assert.equal(pair.next.count, 3);
  assert.equal(pair.next.reason, 'control');
  const fullSet = planRfTests(rfNetwork([lowAB, lowAC, controlBC]), []);
  assert.equal(fullSet.boards.find((b) => b.id === 'A1').status, 'weak');
  assert.equal(fullSet.boards.some((b) => b.status === 'suspect'), false);
  const marginal = planRfTests(rfNetwork([
    measured('A1','B2',-59.5,5), measured('A1','C3',-58.5,5), controlBC,
  ]), ['A1','B2']);
  assert.equal(marginal.next.reason, 'done');
  assert.equal(marginal.hasReference, false);
  assert.equal(marginal.options.more.count, 3);
  assert.ok(marginal.boards.every(b => b.quality.label === 'slight'));
  assert.equal(marginal.boards.some((b) => b.status === 'weak'), false);
});

test('after a disputed triangle ask for a new board, or retest the lossy pair first', () => {
  const previous = measured('A1', 'B2', -61.5, 5);
  const loss = { ...link('C3', 'B2', 'poor'), worstLoss: 12.5 };
  const graph = rfNetwork([previous, loss, measured('C3', 'A1', -60.4, 5)]);
  const plan = planRfTests(graph, ['A1', 'B2']);
  assert.equal(plan.next.reason, 'ask');
  assert.equal(plan.next.a, undefined);
  assert.equal(plan.options.more.a, 'A1');
  assert.equal(plan.options.more.b, undefined);
  assert.deepEqual(plan.options.only, { reason: 'repeat', a: 'C3', b: 'B2', count: 3 });
  for (const ports of [[], ['A1'], ['C3', 'A1'], ['B2', 'A1']]) {
    const waiting = planRfTests(graph, ports);
    assert.equal(waiting.options.key, plan.options.key);
    assert.equal(waiting.options.more.b, undefined);
    assert.equal(waiting.options.only.a, 'C3');
  }
  for (const ports of [['D4', 'A1'], ['B2', 'D4'], ['A1', 'D4', 'B2']]) {
    const added = planRfTests(graph, ports);
    assert.equal(added.next.reason, 'add');
    assert.equal(added.options.key, plan.options.key);
    const next = nextRfRun(added.next, previous, ports);
    assert.deepEqual([next.a, next.b, next.count], ['A1', 'D4', 3]);
    assert.deepEqual(nextRfRun(added.options.only, previous, ports), plan.options.only);
  }
});

test('the worst direction breaks a loss tie even if a different pair is connected', () => {
  const plan = planRfTests(rfNetwork([
    { ...link('A1', 'B2', 'poor'), worstLoss: 6 },
    { ...link('A1', 'C3', 'poor'), worstLoss: 14 },
    controlBC,
  ]), ['A1', 'B2']);
  assert.equal(plan.next.reason, 'ask');
  assert.equal(plan.options.only.b, 'C3');
});

test('a fourth board gets a second partner before the next prompt, even with an older weak pair', () => {
  const plan = planRfTests(rfNetwork([
    measured('A1', 'D4', -16), measured('A1', 'B2', -16),
    measured('A1', 'C3', -16), measured('B2', 'C3', -59, 5),
  ]), ['A1', 'D4']);
  assert.equal(plan.next.reason, 'control');
  assert.ok([plan.next.a, plan.next.b].includes('D4'));
  assert.equal(plan.next.count, 3);
});

test('a new board can interrupt the fifth pair of a four-board batch and leave the control available', () => {
  const graph = rfNetwork([
    measured('C3', 'D4', -58.25, 5), measured('A1', 'D4', -69.75, 5),
    measured('B2', 'C3', -59.625, 5), measured('A1', 'C3', -58.25, 5),
    measured('A1', 'B2', -54.5, 5),
  ]);
  const before = planRfTests(graph, ['C3', 'D4']);
  assert.equal(before.pairs, 5);
  assert.equal(before.next.reason, 'control');
  assert.deepEqual([before.next.a, before.next.b].sort(), ['B2', 'D4']);
  assert.deepEqual(before.options.only, before.next);
  assert.equal(before.options.more.a, 'C3');
  assert.equal(before.options.more.b, undefined);
  for (const keep of ['C3', 'D4']) {
    const plan = planRfTests(graph, ['E5', keep]);
    assert.equal(plan.options.key, before.options.key);
    assert.equal(plan.next.reason, 'add');
    assert.deepEqual([plan.next.a, plan.next.b, plan.next.count], [keep, 'E5', 3]);
    assert.equal(plan.boards.find(b => b.id === keep).caution, keep === 'D4');
    assert.deepEqual([plan.options.only.a, plan.options.only.b].sort(), ['B2', 'D4']);
    assert.equal(plan.pairs, 5);
  }
  assert.equal(planRfTests(graph, ['C3', 'D4', 'E5']).next.reason, 'control');
  assert.equal(planRfTests(graph, ['C3', 'E5', 'F6']).options.more.b, undefined);
  const after = planRfTests(rfNetwork([
    measured('E5', 'C3', -18), ...new Set([...graph.values()].flatMap(p => [...p.values()])),
  ]), ['C3', 'E5']);
  assert.equal(after.pairs, 6);
  assert.notEqual(after.options.key, before.options.key);
  assert.equal(after.next.reason, 'control');
  assert.ok([after.next.a, after.next.b].includes('E5'));
  assert.equal(after.options.more.b, undefined);
});

test('a new board is optional before closing a triangle and after all checks pass', () => {
  const links = [measured('A1', 'B2', -18), measured('A1', 'C3', -17)];
  for (const group of [links, [...links, controlBC]]) {
    const plan = planRfTests(rfNetwork(group), ['B2', 'A1']);
    assert.equal(plan.next.reason, group.length === 2 ? 'control' : 'done');
    assert.equal(plan.options.more.reason, 'add');
    assert.equal(plan.options.more.count, 3);
    assert.equal(plan.options.more.b, undefined);
  }
});

test('adding boards early cannot strand a board whose only comparison partner was later flagged', () => {
  const graph = rfNetwork([ab, ac, controlBC, link('A1', 'D4')]);
  const plan = planRfTests(graph, ['B2', 'D4']);
  assert.equal(plan.boards.find((b) => b.id === 'A1').status, 'suspect');
  assert.equal(plan.next.reason, 'verify');
  assert.deepEqual([plan.next.a, plan.next.b].sort(), ['B2', 'D4']);
  assert.equal(plan.next.count, 3);
  assert.equal(plan.options.more.a, 'B2');
  assert.equal(planRfTests(graph, ['B2', 'E5']).next.reason, 'add');
});

test('smart RF suggests a missing comparison for the four-board screening example', () => {
  const graph = rfNetwork([
    measured('A001', 'B002', -59.5, 5), measured('B002', 'C003', -58.5, 5),
    measured('C003', 'A001', -53, 5), measured('B001', 'A001', -54, 5),
    measured('B001', 'A001', -62, 6),
  ]);
  for (const plugged of [['A001', 'B002'], ['B001','B002']]) {
    const plan = planRfTests(graph, plugged);
    assert.equal(plan.pairs, 4);
    assert.equal(plan.next.reason, 'control');
    assert.deepEqual([plan.next.a, plan.next.b].sort(), ['B001', 'B002']);
    assert.equal(plan.next.count, 3);
  }
});

test('smart RF completes a normal triangle and uses a tested partner for the next board', () => {
  const a = measured('A1', 'B2', -18), b = measured('A1', 'C3', -18);
  assert.equal(planRfTests(rfNetwork([a,b]), []).next.reason, 'control');
  const known = rfNetwork([a,b,controlBC]);
  const result = planRfTests(known, []);
  assert.equal(result.next.reason, 'done');
  assert.ok(result.boards.every((board) => board.status === 'normal'));
  const fresh = planRfTests(known, ['D4', 'B2']);
  assert.deepEqual(fresh.next, { reason: 'new', a: 'D4', b: 'B2', count: 3 });
  const after = rfNetwork([measured('B2', 'D4', -18),a,b,controlBC]);
  const control = planRfTests(after, ['D4', 'C3']);
  assert.equal(control.next.reason, 'control');
  assert.deepEqual([control.next.a, control.next.b].sort(), ['C3', 'D4']);
});

test('signal diagnosis follows the board in mixed modes and every completion order', () => {
  const history = rfNetwork([lowAB, lowAC, controlBC]);
  const report = diagnoseRf(lowAB, history);
  assert.equal(report.suspect, undefined);
  assert.deepEqual(report.boards[0].signal, {
    status: 'weak',
    step: 2,
    count: 2,
    total: 2,
    good: -20,
    min: -28,
    max: -23,
  });
  assert.equal(report.boards[1].signal.status, 'normal');
  const reverse = diagnoseRf(measured('C3', 'A1', -28), history);
  assert.deepEqual(reverse.boards[1].signal, report.boards[0].signal);
  const last = diagnoseRf(controlBC, rfNetwork([lowAB, lowAC]));
  assert.deepEqual(
    last.weakThird.map((b) => b.id),
    ['A1']
  );
  assert.deepEqual(last.third, []);
});

test('one pair or a missing control only prompts a cross-check', () => {
  const repeated = rfNetwork([lowAB, measured('B2', 'A1', -25)]);
  assert.equal(diagnoseRf(lowAB, repeated).boards[0].signal.status, 'unknown');
  const two = diagnoseRf(lowAC, repeated);
  assert.equal(two.boards[0].signal.status, 'unknown');
  assert.deepEqual(two.signalNext, { role: 'B', id: 'B2' });
  assert.deepEqual(diagnoseRf(controlBC, repeated).signalNext, {
    role: 'B',
    id: 'A1',
  });
});

test('missing, lossy, weak or differently placed controls cannot confirm weak signal', () => {
  for (const control of [
    bc,
    { ...controlBC, grade: 'poor' },
    measured('B2', 'C3', -20.01),
    { ...controlBC, signals: controlBC.signals.slice(1) },
  ]) {
    const report = diagnoseRf(lowAB, rfNetwork([lowAC, control]));
    assert.equal(report.boards[0].signal.status, 'unknown');
  }
  const firstAB = measured('A1', 'B2', -49, 1, full);
  const firstAC = measured('A1', 'C3', -50, 1, full);
  assert.equal(
    diagnoseRf(firstAB, rfNetwork([firstAC, controlBC])).boards[0].signal
      .status,
    'unknown'
  );
  assert.notEqual(
    diagnoseRf(lowAB, rfNetwork([firstAC, controlBC])).boards[0].signal.status,
    'weak'
  );
});

test('signal needs a strict majority and a deficit of at least 3 dB', () => {
  const ad = measured('A1', 'D4', -18);
  const ae = measured('A1', 'E5', -18);
  const status = (...links) =>
    diagnoseRf(lowAB, rfNetwork(links)).boards[0].signal.status;
  assert.equal(status(lowAC, controlBC, ad), 'weak');
  assert.equal(status(lowAC, controlBC, ad, ae), 'normal');
  assert.equal(
    status(measured('C3', 'A1', -22.99), lowAC, controlBC),
    'normal'
  );
  assert.equal(status(lowAC, controlBC, { ...ad, grade: 'poor' }, ae), 'weak');
  assert.equal(status(lowAC, controlBC, { ...ad, signals: [] }, ae), 'weak');
  assert.equal(status(lowAC), 'unknown');
});

test('delivery fault and weak RSSI can be reported for different boards at once', () => {
  const ad = link('A1', 'D4');
  const bd = link('B2', 'D4');
  const d = diagnoseRf(ad, rfNetwork([lowAB, lowAC, controlBC, bd]));
  assert.equal(d.suspect, 'B');
  assert.equal(d.boards[0].signal.status, 'weak');
  assert.equal(d.boards[0].signal.total, 2);
  assert.equal(d.boards[0].failed, 1);
});

test('the 3 dB boundary changes follow-up, never the strict reference threshold', () => {
  for (const [value, state, verdict] of [
    [-58, 'stable', 'reference'],
    [-58.25, 'slight', 'slight'],
    [-60.999, 'slight', 'slight'],
    [-61, 'weak', 'recheck'],
    [-69.75, 'weak', 'recheck'],
  ]) {
    const sample = measured('A1', 'B2', value, 5);
    const links = [sample, measured('A1', 'C3', -18), controlBC];
    const plan = planRfTests(rfNetwork(links), []);
    assert.equal(rfSignalState(sample), state);
    assert.equal(diagnoseRf(sample, rfNetwork(links)).result, state);
    assert.equal(plan.boards.find(b => b.id === 'A1').quality.label, verdict);
    assert.equal(plan.next.reason, state === 'weak' ? 'ask' : 'done');
  }
});

test('mixed loss prioritizes the contested board without excluding it or convicting a peer', () => {
  const moderate = { ...link('A1', 'D4', 'poor'), worstLoss: 10 };
  const good = [controlBC, measured('B2', 'D4', -17), measured('C3', 'D4', -18)];
  const graph = rfNetwork([ab, ac, moderate, ...good]);
  const plan = planRfTests(graph, ['C3', 'B2']);
  assert.equal(plan.boards.find(b => b.id === 'A1').quality.label, 'priority');
  assert.ok(plan.boards.every(b => b.usablePartners === 3 && b.status !== 'suspect'));
  assert.equal(plan.options.only.verifyLoss, 'A1');
  assert.deepEqual([plan.options.only.a, plan.options.only.b], ['A1', 'D4']);
  for (const edges of [
    [ab, ac, moderate],
    [ab, link('A1', 'C3', 'abnormal', 6), moderate, ...good],
    [ab, ac, measured('A1', 'D4', -17), ...good],
  ]) assert.notEqual(boardReports(edges).A1.quality.label, 'priority');
});

test('a confirmed suspect partner contributes to neither part of the ranking ratio', () => {
  const clean = [
    measured('G1', 'G2', -18), measured('G1', 'G3', -18), measured('G2', 'G3', -18),
    measured('G4', 'G2', -60, 5), measured('G4', 'G3', -60, 5),
  ];
  const reports = boardReports([link('X1', 'G1'), link('X1', 'G2'), ...clean]);
  assert.equal(reports.X1.quality.label, 'suspect');
  assert.equal(reports.G1.quality.label, 'reference');
  assert.equal(reports.G1.rank.position, 1);
  assert.ok(reports.G1.rank.position < reports.G4.rank.position);
  assert.equal(reports.G1.failed, 1);
  assert.equal(reports.G1.usablePartners, 2);
});

test('missing coverage is reported before a redundant three-placement control', () => {
  for (const step of [1, 3, 4]) {
    for (const graph of [
      [link('A1','B2','abnormal',step,full), link('A1','C3','abnormal',step,full)],
      [measured('B2','A1',-76,step,full), measured('A1','C3',-76,step,full)],
    ]) {
      const plan = planRfTests(rfNetwork(graph), ['B2','C3']);
      assert.equal(plan.next.reason, 'missing');
      assert.equal(rfNeedsSix(plan.next), true);
      assert.deepEqual([plan.next.a, plan.next.b].sort(), ['B2','C3']);
      assert.equal(plan.next.count, 3);
      assert.equal(plan.options.more.count, 3);
    }
  }
  const repeat = planRfTests(rfNetwork([measured('A1','B2',-76,4,full),
    measured('A1','C3',-18),controlBC]), []).options.only;
  assert.equal(rfNeedsSix(repeat), true);
  assert.equal(repeat.count, 3);
});

test('missing RSSI cannot create a three-way tie for first or finish screening', () => {
  const partial = (a, b, step, steps) => {
    const pair = measured(a, b, -18, 2, steps);
    return { ...pair, signals: pair.signals.filter(s => s.step !== step) };
  };
  const missing = [partial('A1','B2',5), partial('A1','C3',5), partial('B2','C3',5)];
  const plan = planRfTests(rfNetwork(missing), ['C3', 'B2']);
  assert.equal(plan.next.reason, 'incomplete');
  assert.equal(rfNeedsSix(plan.next), false);
  assert.ok(plan.boards.every(b => !b.rank && b.quality.label === 'incomplete'));
  assert.equal(plan.hasReference, false);
  assert.equal(planRfTests(rfNetwork(missing), ['C3', 'N1']).next.reason, 'add');
  const extra = planRfTests(rfNetwork([partial('A1','B2',4,full)]), []);
  assert.equal(extra.next.reason, 'incomplete-six');
  assert.equal(rfNeedsSix(extra.next), true);
});

test('two weak partners cannot turn a single remaining control into a reference', () => {
  const pairs = [controlBC, ...['B2','C3'].flatMap(id =>
    ['W1','W2'].map(w => measured(id,w,-65,5))), measured('W1','W2',-65,5)];
  const plan = planRfTests(rfNetwork(pairs), []);
  assert.deepEqual(plan.boards.filter(b => b.status === 'weak').map(b => b.id), ['W1','W2']);
  assert.ok(plan.boards.filter(b => b.id === 'B2' || b.id === 'C3')
    .every(b => b.usablePartners === 1 && b.quality.label === 'pair-good'));
  assert.equal(plan.needsControl, true);
  assert.equal(plan.hasReference, false);
});

test('prefer a verified reference when planning and respect a connected new pair', () => {
  const graph = rfNetwork([
    measured('A1', 'B2', -18), measured('A1', 'C3', -18), measured('C3', 'B2', -59, 5),
  ]);
  const before = planRfTests(graph, ['B2', 'C3']);
  assert.equal(before.options.more.a, 'A1');
  const next = planRfTests(graph, ['C3', 'NEW5']).next;
  assert.equal(next.reason, 'new');
  assert.deepEqual([next.a, next.b].sort(), ['C3', 'NEW5']);
});
