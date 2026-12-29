import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function object(text, name) {
  assert.equal(typeof text, 'string', name + ' missing');
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new Error(name + ' contains invalid JSON', { cause });
  }
  assert.ok(
    value && typeof value === 'object' && !Array.isArray(value),
    name + ' must be an object'
  );
  return value;
}

// Validate once before the replacement can repair corrupt files with defaults,
// and again after it exits. Use only the disposable smoke-test profile.
export function checkReopenFiles(profile) {
  const read = (name) =>
    object(readFileSync(join(profile, name), 'utf8'), name);
  const expected = read('relaunch.pending');
  const settings = read('gui-settings.dat');
  const config = object(settings['config.json'], 'config.json');
  assert.ok(
    expected.uuid && config.uuid === expected.uuid,
    'profile UUID changed'
  );
  assert.equal(config.useTray, true, 'saved tray preference changed');
  read('gui-cache.dat');
  const state = read('.window-state.json');
  for (const key of ['width', 'height']) {
    assert.ok(
      Number.isSafeInteger(state[key]) && state[key] > 0,
      'invalid window ' + key
    );
  }
  for (const key of ['x', 'y']) {
    if (key in state)
      assert.ok(Number.isSafeInteger(state[key]), 'invalid window ' + key);
  }
  if ('minimized' in state) assert.equal(typeof state.minimized, 'boolean');
  return expected.pid;
}

function stillRunning(pid) {
  // Signal 0 only checks for existence. Never terminate a process in this test.
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

export async function checkReopenProcesses(
  lines,
  firstPid,
  timeout = 4000,
  probe = stillRunning
) {
  const roles = ['first', 'second', 'restarted'];
  const pids = roles.map((role) => {
    const prefix = 'reopen ' + role + ' ';
    const rows = lines.filter((line) => line.startsWith(prefix));
    assert.equal(rows.length, 1, 'unexpected number of processes for ' + role);
    const pid = Number(rows[0].slice(prefix.length));
    assert.ok(Number.isSafeInteger(pid) && pid > 0, 'invalid PID for ' + role);
    return pid;
  });
  assert.equal(pids[0], firstPid, 'wrong original process');
  assert.equal(new Set(pids).size, roles.length, 'duplicate process ID');
  assert.ok(
    lines.includes('second-exit ' + pids[1] + ' 0'),
    'second process did not exit cleanly'
  );
  const until = Date.now() + timeout;
  for (;;) {
    const alive = pids.filter(probe);
    if (!alive.length) return;
    if (Date.now() >= until)
      throw new Error('Processes still running: ' + alive.join(', '));
    await delay(100);
  }
}

if (import.meta.main) {
  const [, , profile, first] = process.argv;
  const lines = readFileSync(join(profile, 'test.log'), 'utf8').split(/\r?\n/);
  await checkReopenProcesses(lines, Number(first));
  assert.ok(lines.includes('OK profile before replacement startup'));
  assert.equal(checkReopenFiles(profile), Number(first));
  console.log(
    'OK all three Electron processes exited, settings, cache and window state preserved'
  );
}
