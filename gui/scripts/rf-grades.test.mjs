import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getRfDeliveryGrade,
  getRfOverallGrade,
  getRfSignalGoodThreshold,
  getRfSignalGrade,
} from '../src/diagnostics/ui/rf-grades.ts';

test('RF signal cutoffs are inclusive for all six original placement IDs', () => {
  const cutoffs = [
    [-29, -39, -47],
    [-18, -20, -24],
    [-24, -29, -40],
    [-52, -60, -79],
    [-52, -58, -68],
    [-50, -57, -67],
  ];
  cutoffs.forEach(([excellent, good, poor], index) => {
    const step = index + 1;
    assert.equal(getRfSignalGoodThreshold(step), good);
    for (const [dbm, grade] of [
      [excellent, 'excellent'],
      [excellent - 0.1, 'good'],
      [good, 'good'],
      [good - 0.1, 'poor'],
      [poor, 'poor'],
      [poor - 0.1, 'abnormal'],
    ]) {
      assert.equal(getRfSignalGrade(step, dbm), grade, `pose ${step} at ${dbm} dBm`);
    }
  });
});

test('invalid RF placement or missing RSSI cannot produce a signal grade', () => {
  for (const step of [0, 7]) {
    assert.equal(getRfSignalGoodThreshold(step), undefined);
    assert.equal(getRfSignalGrade(step, -18), undefined);
  }
  for (const rssi of [NaN, Infinity, -Infinity]) {
    assert.equal(getRfSignalGrade(2, rssi), undefined);
  }
});

test('RF delivery handles loss boundaries, empty rounds and absent transmissions', () => {
  assert.equal(getRfDeliveryGrade(0, 0), undefined);
  assert.equal(getRfDeliveryGrade(200, 199), 'excellent');
  assert.equal(getRfDeliveryGrade(200, 196), 'good');
  assert.equal(getRfDeliveryGrade(200, 190), 'pass');
  assert.equal(getRfDeliveryGrade(200, 170), 'poor');
  assert.equal(getRfDeliveryGrade(200, 169), 'abnormal');
  assert.equal(getRfDeliveryGrade(200, 197, 2), 'good');
  assert.equal(getRfDeliveryGrade(200, 197, 3), 'abnormal');
});

test('RF overall grade keeps poor delivery visible even with strong signal', () => {
  assert.equal(getRfOverallGrade('excellent', true), 'excellent');
  assert.equal(getRfOverallGrade('excellent', false), 'good');
  for (const allStrong of [true, false]) {
    assert.equal(getRfOverallGrade('good', allStrong), 'good');
    assert.equal(getRfOverallGrade('pass', allStrong), 'good');
    assert.equal(getRfOverallGrade('poor', allStrong), 'poor');
    assert.equal(getRfOverallGrade('abnormal', allStrong), 'abnormal');
  }
});
