import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { win32 } from 'node:path';
import test from 'node:test';
import {
  claimInstance,
  createCloseGuard,
  observeServer,
  stopDesktopServer,
  windowsJavaLaunch,
  withDeadline,
} from '../electron/diagnostics/startup.ts';

const resources = 'D:\\用户 甲\\VR 测试\\resources';
const bundled = win32.join(resources, 'jre', 'bin', 'java.exe');
const valid = 'openjdk version "17.0.12"';

test('native close waits for the renderer without extending the deadline on repeat', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  const guard = createCloseGuard(() => events.push('quit'));
  guard.request((id) => events.push(id));
  t.mock.timers.tick(2499);
  guard.request(() => assert.fail('duplicate request'));
  assert.deepEqual(events, [1]);
  t.mock.timers.tick(1);
  assert.deepEqual(events, [1, 'quit']);
});

test('prompt replies, stale acknowledgements and closing windows cancel only the right timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let count = 0;
  const guard = createCloseGuard(() => count++);
  guard.request((id) => guard.acknowledge(id));
  t.mock.timers.tick(60000);
  assert.equal(count, 0);
  guard.request((id) => guard.acknowledge(id - 1));
  t.mock.timers.tick(2500);
  assert.equal(count, 1);
  guard.request(() => {});
  guard.cancel();
  t.mock.timers.tick(2500);
  assert.equal(count, 1);
});

test('an IPC send exception falls back to quit exactly once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let count = 0;
  createCloseGuard(() => count++).request(() => {
    throw new Error('gone');
  });
  t.mock.timers.tick(5000);
  assert.equal(count, 1);
});

test('pending startup cannot hold quit forever and a late child is closed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { promise, resolve } = Promise.withResolvers();
  let pending = 0;
  const quit = stopDesktopServer(promise, () => pending++);
  t.mock.timers.tick(2000);
  await quit;
  assert.equal(pending, 1);
  const { server, child, requests } = stub();
  resolve(server);
  await Promise.resolve();
  assert.deepEqual(requests, ['exit\n']);
  child.emit('close', 0, null);
});

test('reused or failed server does not attempt to stop an external process', async () => {
  const pending = () => assert.fail('no timeout expected');
  await stopDesktopServer(Promise.resolve(undefined), pending);
  await stopDesktopServer(Promise.reject(new Error('port busy')), pending);
});

test('server close errors are reported, not mistaken for a startup timeout', async () => {
  const server = {
    close() {
      throw new Error('blocked');
    },
  };
  await assert.rejects(
    stopDesktopServer(Promise.resolve(server), () => {}),
    /blocked/
  );
});

test('packaged runtime works with no Java installed, including spaces and Unicode', async () => {
  const result = await windowsJavaLaunch(
    resources,
    true,
    {},
    async () => valid
  );
  assert.equal(result.javaBin, bundled);
  assert.equal(result.env.JAVA_HOME, win32.join(resources, 'jre'));
});

test('probe and launch isolate case-insensitive Java overrides without modifying parent', async () => {
  const parent = Object.freeze({
    java_home: 'C:\\system',
    Jre_Home: 'C:\\old',
    Java_Tool_Options: 'bad',
    _JAVA_OPTIONS: 'bad',
    JDK_JAVA_OPTIONS: 'bad',
    CLASSPATH: 'bad',
    APPDATA: '用户资料',
    TEMP: 'D:\\临时 目录',
    Path: 'system32',
  });
  const original = { ...parent };
  let probed;
  const result = await windowsJavaLaunch(
    resources,
    true,
    parent,
    async (path, env) => {
      assert.equal(path, bundled);
      probed = env;
      return valid;
    }
  );
  assert.equal(result.env, probed);
  assert.deepEqual(result.env, {
    JAVA_HOME: win32.join(resources, 'jre'),
    APPDATA: parent.APPDATA,
    TEMP: parent.TEMP,
    Path: parent.Path,
  });
  assert.deepEqual(parent, original);
});

for (const code of [
  'ENOENT',
  'EPERM',
  0xc0000142,
  'ETIMEDOUT',
  'old',
  'invalid',
]) {
  test('packaged runtime never falls back after ' + code, async () => {
    const tried = [];
    await assert.rejects(
      windowsJavaLaunch(
        resources,
        true,
        { JAVA_HOME: 'C:\\system' },
        async (path) => {
          tried.push(path);
          if (path !== bundled) return valid;
          if (code === 'old') return 'java version "11"';
          if (code === 'invalid') return 'not a JVM';
          throw Object.assign(new Error('probe failed'), { code });
        }
      ),
      /内置.*重新安装/
    );
    assert.deepEqual(tried, [bundled]);
  });
}

test('development can still use the configured JDK', async () => {
  const result = await windowsJavaLaunch(
    resources,
    false,
    { JAVA_HOME: 'C:\\JDK 21' },
    async (path) => (path === bundled ? 'bad' : valid)
  );
  assert.equal(result.javaBin, 'C:\\JDK 21\\bin\\java.exe');
  assert.equal(result.env.JAVA_HOME, 'C:\\JDK 21');
});

function stub() {
  const requests = [];
  const child = Object.assign(new EventEmitter(), {
    pid: 123,
    exitCode: null,
    signalCode: null,
    stdin: Object.assign(new EventEmitter(), {
      end: (line) => requests.push(line),
    }),
    kill: () => requests.push('kill'),
  });
  const server = observeServer(child, {
    quitting: () => false,
    send() {},
    exited() {},
    fail: (reason) => requests.push(reason),
  });
  return { server, child, requests };
}

test('normal shutdown cancels both timeout callbacks, even for repeat requests', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, child, requests } = stub();
  server.close();
  server.close();
  child.emit('close', 0, null);
  await server.waitForExit();
  t.mock.timers.tick(31000);
  server.close();
  assert.deepEqual(requests, ['exit\n']);
});

test('unresponsive owned child is terminated once after its grace period', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, child, requests } = stub();
  server.close();
  t.mock.timers.tick(4999);
  assert.deepEqual(requests, ['exit\n']);
  t.mock.timers.tick(1);
  child.stdin.emit('error', new Error('pipe closed'));
  child.emit('close', null, 'SIGTERM');
  await server.waitForExit();
  assert.deepEqual(requests, ['exit\n', 'kill']);
});

test('closed input does not hang shutdown or cause repeated termination', async () => {
  const { server, child, requests } = stub();
  child.stdin.destroyed = true;
  server.close();
  server.close();
  child.emit('close', 1, null);
  await server.waitForExit();
  assert.deepEqual(requests, ['kill']);
});

test('a hung shutdown step has a deadline and completed work clears the timer', async () => {
  assert.equal(
    await withDeadline(Promise.resolve('done'), 1000, 'test'),
    'done'
  );
  await assert.rejects(
    withDeadline(new Promise(() => {}), 10, 'test'),
    /test timeout/
  );
});

test('reopening while the previous instance is saving never shows a shutting-down window', () => {
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => true,
  });
  let queued = false;
  claimInstance(
    app,
    () => assert.fail('window is closing'),
    () => (queued = true)
  );
  app.emit('second-instance');
  assert.equal(queued, true);
});
