import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  portableDirectory,
  portableJavaEnv,
  driverFeedback,
  shouldPromptDriverSetup,
} from '../electron/diagnostics/portable.ts';
import {
  windowsJavaLaunch,
  serverArgs,
} from '../electron/diagnostics/startup.ts';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), '绿色版 测试-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const resources = join(dir, 'resources');
  mkdirSync(resources);
  return { dir, resources };
}

test('portable mode follows the packaged resources, not an existing data directory', (t) => {
  const { dir, resources } = fixture(t);
  assert.equal(portableDirectory(true, resources), undefined);
  assert.equal(existsSync(join(dir, 'data')), false);
  writeFileSync(join(resources, 'portable.flag'), '1');
  assert.equal(portableDirectory(false, resources), undefined);
  const data = portableDirectory(true, resources);
  assert.equal(data, join(dir, 'data'));
  writeFileSync(join(data, 'vrconfig.yml'), 'keep');
  assert.equal(portableDirectory(true, resources), data);
  assert.equal(readFileSync(join(data, 'vrconfig.yml'), 'utf8'), 'keep');
  assert.ok(
    serverArgs('test.jar', data, join(data, 'native-temp'), {}).includes(
      '-Dslimevr.dataDir=' + data
    )
  );
});

test('unavailable portable storage never falls back to the installed profile', (t) => {
  const { dir, resources } = fixture(t);
  writeFileSync(join(resources, 'portable.flag'), '1');
  writeFileSync(join(dir, 'data'), 'occupied');
  assert.throws(() => portableDirectory(true, resources));
  assert.equal(readFileSync(join(dir, 'data'), 'utf8'), 'occupied');
});

test('portable server cannot auto-register a driver, explicit action is scoped to its own child', async () => {
  const inherited = {
    slime_server_disable_installer: '0',
    VR_PATHREG_OVERRIDE: 'test',
    JAVA_TOOL_OPTIONS: 'bad',
  };
  const { env } = await windowsJavaLaunch(
    'D:\\绿色版\\resources',
    true,
    portableJavaEnv(inherited),
    async () => 'openjdk version "17"'
  );
  assert.equal(env.SLIME_SERVER_DISABLE_INSTALLER, '1');
  assert.equal(env.slime_server_disable_installer, undefined);
  assert.equal(env.JAVA_TOOL_OPTIONS, undefined);
  const manual = portableJavaEnv(env, true);
  assert.equal(manual.SLIME_SERVER_DISABLE_INSTALLER, undefined);
  assert.equal(manual.VR_PATHREG_OVERRIDE, 'test');
  assert.equal(env.SLIME_SERVER_DISABLE_INSTALLER, '1');
  assert.equal(inherited.slime_server_disable_installer, '0');
});

test('driver messages distinguish verified actions, existing drivers and missing evidence', () => {
  const result = (s, remove = false) =>
    driverFeedback('SLIMEVR_DRIVER_RESULT=' + s + '\r\n', remove);
  assert.match(result('adddriver verified'), /已注册/);
  assert.match(result('removedriver verified', true), /已取消/);
  assert.match(result('using SteamVR drivers folder'), /已有/);
  assert.match(result('driver already installed'), /已有/);
  assert.match(result('driver installed more than once'), /多个/);
  assert.match(
    result('no registration for this application', true),
    /无需取消/
  );
  assert.match(result('OpenVR paths not initialized'), /启动一次/);
  assert.match(result('adddriver verified', true), /未能确认/);
  assert.match(result('adddriver failed readback'), /未能确认/);
  assert.match(driverFeedback('', false), /未能确认/);
});

test('startup driver reminder triggers only when SteamVR lacks a SlimeVR driver and prompt is not dismissed', () => {
  const out = (s) => 'SLIMEVR_DRIVER_RESULT=' + s + '\r\n';
  assert.equal(shouldPromptDriverSetup(out('driver missing'), false), true);
  assert.equal(shouldPromptDriverSetup(out('driver missing'), true), false);
  for (const status of [
    'driver already installed',
    'using SteamVR drivers folder',
    'driver installed more than once',
    'SteamVR unavailable',
    'OpenVR paths not initialized',
    'incomplete driver',
    'runtime unavailable',
    'check failed',
  ]) {
    assert.equal(shouldPromptDriverSetup(out(status), false), false, status);
  }
  assert.equal(shouldPromptDriverSetup('', false), false);
});
