import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkReopenFiles,
  checkReopenProcesses,
} from './windows-reopen-checks.mjs';

test('reopen rejects truncated, reset and missing profile data', (t) => {
  const profile = mkdtempSync(join(tmpdir(), 'reopen-'));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const put = (file, data) =>
    writeFileSync(join(profile, file), JSON.stringify(data));
  const config = (data) =>
    put('gui-settings.dat', { 'config.json': JSON.stringify(data) });
  put('relaunch.pending', { pid: 42, uuid: 'saved' });
  put('gui-cache.dat', {});
  put('.window-state.json', { width: 1200, height: 700, x: -900 });
  assert.throws(() => checkReopenFiles(profile), /ENOENT/);
  writeFileSync(join(profile, 'gui-settings.dat'), '{"config.json":');
  assert.throws(() => checkReopenFiles(profile), /gui-settings.dat/);
  put('gui-settings.dat', { 'config.json': '{' });
  assert.throws(() => checkReopenFiles(profile), /config.json/);
  config({ uuid: 'reset', useTray: true });
  assert.throws(() => checkReopenFiles(profile), /UUID/);
  config({ uuid: 'saved', useTray: false });
  assert.throws(() => checkReopenFiles(profile), /preference/);
  config({ uuid: 'saved', useTray: true });
  assert.equal(checkReopenFiles(profile), 42);
  put('gui-cache.dat', []);
  assert.throws(() => checkReopenFiles(profile), /gui-cache.dat/);
  put('gui-cache.dat', {});
  writeFileSync(join(profile, '.window-state.json'), '');
  assert.throws(() => checkReopenFiles(profile), /window-state.json/);
  put('.window-state.json', { width: 0, height: 700 });
  assert.throws(() => checkReopenFiles(profile), /width/);
});

const events = [
  'reopen first 41',
  'reopen second 42',
  'reopen restarted 43',
  'second-exit 42 0',
];

test('reopen detects lingering processes even when exit messages were logged', async () => {
  for (const pid of [41, 42, 43]) {
    await assert.rejects(
      checkReopenProcesses(events, 41, 0, (id) => id === pid),
      new RegExp('still running: ' + pid)
    );
  }
  await checkReopenProcesses(events, 41, 0, () => false);
});

test('reopen rejects duplicate or missing roles, wrong IDs and failed second launch', async () => {
  const check = (lines) => checkReopenProcesses(lines, 41, 0, () => false);
  await assert.rejects(
    check([...events, 'reopen restarted 44']),
    /number of processes/
  );
  await assert.rejects(check(events.slice(1)), /number of processes/);
  await assert.rejects(
    check(['reopen first 44', ...events.slice(1)]),
    /wrong original/
  );
  await assert.rejects(
    check([...events.slice(0, 3), 'second-exit 42 1']),
    /exit cleanly/
  );
  await assert.rejects(check(events.slice(0, 3)), /exit cleanly/);
});
