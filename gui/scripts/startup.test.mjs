import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import {
  claimInstance,
  checkServerPorts,
  portAvailable,
  listenerPid,
  javaMajor,
  chooseJava,
  javaFailure,
} from '../electron/diagnostics/startup.ts';

test('launch twice while loading, then restore a minimized or hidden window', () => {
  const app = new EventEmitter();
  let locks = 0,
    win = null;
  app.requestSingleInstanceLock = () => ++locks === 1;
  const ready = claimInstance(app, () => win);
  assert.ok(ready);
  assert.equal(
    claimInstance(app, () => win),
    null
  );
  assert.equal(app.listenerCount('second-instance'), 1);
  app.emit('second-instance');
  const calls = [];
  win = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => calls.push('restore'),
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
  };
  ready();
  ready();
  assert.deepEqual(calls, ['restore', 'show', 'focus']);
  win.isMinimized = () => false;
  app.emit('second-instance');
  assert.deepEqual(calls.slice(3), ['show', 'focus']);
  win.isDestroyed = () => true;
  app.emit('second-instance');
  assert.equal(calls.length, 5);
});
test('all three listener conflicts block automatic launch, even without PID access', async () => {
  for (const busy of [21110, 21111, 21112]) {
    await assert.rejects(
      checkServerPorts(
        false,
        async (p) => p !== busy,
        async () => '(java.exe PID 123)'
      ),
      new RegExp(busy + '.*java.exe PID 123')
    );
  }
  await assert.rejects(
    checkServerPorts(
      false,
      async () => false,
      async () => {
        throw new Error('denied');
      }
    ),
    /21112/
  );
  assert.equal(await checkServerPorts(false, async () => true), 'start');
  assert.equal(await checkServerPorts(true, async (p) => p !== 21112), 'reuse');
});
test('real loopback probe detects occupied and then releases the test socket', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  try {
    assert.equal(await portAvailable(port), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await portAvailable(port), true);
  assert.equal(await portAvailable(port), true);
});
test('Windows TCP ownership matches listeners only, including wildcard addresses', () => {
  const rows =
    ' TCP 127.0.0.1:21112 127.0.0.1:55555 ESTABLISHED 123\n TCP 0.0.0.0:21112 0.0.0.0:0 LISTENING 456\n TCP [::]:21111 [::]:0 LISTENING 67';
  assert.equal(listenerPid(rows, 21112), '456');
  assert.equal(listenerPid(rows, 21111), '67');
  assert.equal(listenerPid(rows, 21110), undefined);
});
test('Java runtime selection supports 8, 17 and 21 and only starts a supported runtime', async () => {
  assert.equal(javaMajor('java version "1.8.0_401"'), 8);
  assert.equal(javaMajor('openjdk version "17.0.17" 2025-10-21'), 17);
  assert.equal(javaMajor('openjdk version "21-ea"'), 21);
  assert.equal(javaMajor('warning: 17.0.0'), undefined);
  const seen = [];
  const result = await chooseJava(
    [null, 'bundled', 'bundled', 'old', 'system', 'later'],
    async (p) => {
      seen.push(p);
      if (p === 'bundled') throw Object.assign(new Error(), { code: 'ENOENT' });
      return p === 'old' ? 'java version "11.0.9"' : 'openjdk version "21.0.6"';
    }
  );
  assert.deepEqual(seen, ['bundled', 'old', 'system']);
  assert.equal(result, 'system');
});
test('Java startup diagnostics distinguish initialization, version, timeout and access errors', async () => {
  for (const code of [0xc0000142, 0xc0000142 | 0])
    assert.match(javaFailure(code), /0xC0000142/);
  assert.match(javaFailure('ENOENT'), /未找到/);
  assert.match(javaFailure('EPERM'), /权限/);
  assert.match(javaFailure(1, 'UnsupportedClassVersionError'), /版本过低/);
  assert.match(javaFailure(1, 'java.net.BindException'), /端口/);
  assert.match(javaFailure(1, 'Invalid or corrupt jarfile'), /损坏/);
  assert.match(javaFailure(1, 'OutOfMemoryError'), /内存/);
  await assert.rejects(
    chooseJava(['slow'], async () => {
      throw { killed: true };
    }),
    /超时/
  );
  await assert.rejects(
    chooseJava(['old'], async () => 'java version "11"'),
    /Java 11 版本过低/
  );
  await assert.rejects(
    chooseJava(['bad'], async () => 'unknown'),
    /无法识别/
  );
});
