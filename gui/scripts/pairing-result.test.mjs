import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFirmwareReadout } from '../src/diagnostics/firmware-info.ts';
import {
  SmolPairResponseT,
  SmolPairStage as Stage,
  SmolPairStatus as Status,
} from '../build/diagnostics/generated/diagnostics_generated.js';
import { pairingCause, pairingView } from '../build/diagnostics/ui/pairing-result.js';

function simulate(status, line = 'IMU: None | Mag: None (disabled)', flags = {}, timedOut = false) {
  const reply = Object.assign(
    new SmolPairResponseT(5, status, Stage.WAITING_FOR_POSE, 'Board: promicro_uf2\r\n' + line),
    { receiverSeen: true, trackerReports: 0, trackerChannel: 84, receiverChannel: 84 },
    flags
  );
  const imu = parseFirmwareReadout(reply.trackerInfo)?.imu;
  return { ...pairingView(reply, imu, timedOut, 90), cause: pairingCause(reply, imu) };
}

test('bare board waits without rotation instructions, then finishes only the pairing step', () => {
  const waiting = simulate(Status.IN_PROGRESS);
  assert.ok(waiting.missingImu && waiting.waiting && !waiting.savedWithoutImu);
  assert.equal(waiting.progress, 90);
  for (const status of [Status.SUCCESS, Status.NO_WIRELESS_DATA]) {
    for (const line of ['IMU: None', 'IMU: NONE | Mag: None (disabled)', '\x1b[34mIMU: none\x1b[0m']) {
      const view = simulate(status, line);
      assert.equal(view.title, 'diagnostics_pair-no-imu-title');
      assert.equal(view.progress, 100);
      assert.ok(view.savedWithoutImu && view.savedOnly && !view.succeeded && !view.working);
    }
  }
});

test('missing, unsearched and identified IMUs keep normal wireless diagnostics', () => {
  for (const line of ['', 'IMU: not searching', 'IMU: unknown', 'IMU: --', 'IMU: LSM6DSV | Mag: None']) {
    const view = simulate(Status.NO_WIRELESS_DATA, line);
    assert.equal(view.title, 'diagnostics_pair-saved-title');
    assert.ok(!view.missingImu && !view.succeeded);
    assert.equal(view.progress, 90);
  }
  assert.equal(simulate(Status.NO_WIRELESS_DATA, 'IMU: not searching').cause, 'imu-off');
});

test('a real pose overrides a stale None line and a timeout never completes pairing', () => {
  const live = simulate(Status.CONNECTED);
  assert.ok(live.succeeded && !live.savedWithoutImu);
  assert.equal(live.title, 'diagnostics_pair-complete-title');
  const interrupted = simulate(Status.IN_PROGRESS, undefined, {}, true);
  assert.ok(!interrupted.missingImu && !interrupted.working && !interrupted.succeeded);
  assert.equal(interrupted.title, 'diagnostics_pair-incomplete-title');
});

test('serial errors, conflicting wireless reports and different channels override bare-board guidance', () => {
  for (const status of [Status.TRACKER_UNCONFIRMED, Status.RECEIVER_REJECTED, Status.CHANNEL_MISMATCH,
    Status.RECEIVER_FULL, Status.PORT_BUSY, Status.ERROR, Status.TRACKER_NO_REPLY]) {
    const view = simulate(status);
    assert.ok(!view.savedWithoutImu && !view.succeeded);
    assert.equal(view.title, 'diagnostics_pair-incomplete-title');
  }
  for (const [flags, cause] of [
    [{ slotConflict: true }, 'slot'],
    [{ otherReceiverPose: true }, 'other'],
    [{ receiverChannel: 70 }, 'frequency-diff'],
  ]) {
    const view = simulate(Status.NO_WIRELESS_DATA, undefined, flags);
    assert.equal(view.cause, cause);
    assert.ok(!view.savedWithoutImu && !view.succeeded);
  }
});
