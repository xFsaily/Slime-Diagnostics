// Optional Windows integration test. No installer, user profile or devices needed.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmod,
  cp,
  mkdtemp,
  open,
  readFile,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  observeServer,
  portAvailable,
  serverArgs,
  windowsJavaLaunch,
  withDeadline,
} from '../electron/diagnostics/startup.ts';

const run = promisify(execFile);
const build = resolve(import.meta.dirname, '../../build');
const helper = join(build, 'native/Release/DiagnosticsFileCheck.exe');
const jdk = process.argv[2] || process.env.JAVA_HOME;
assert.equal(process.platform, 'win32');
assert.ok(jdk, 'Pass the JDK directory as the first argument or set JAVA_HOME');
const lab = await mkdtemp(join(build, '桌面兼容 测试-'));
const installed = join(lab, '中文 用户', 'Slime Diagnostics');
const resources = join(installed, 'resources');
const jar = join(resources, 'slimevr.jar');
const separate = join(lab, '另一目录');
const jre = join(resources, 'jre');
const local = { windowsHide: true, cwd: lab };

async function guard(dir, expected, msi = false) {
  const args = [dir + '\\.'];
  if (msi) args.push('2'); // Silent MSI, no dialog.
  const code = await run(helper, args, { ...local, timeout: 10000 }).then(
    () => 0,
    (error) => error.code
  );
  assert.equal(code, expected, 'File check ' + dir + ' MSI=' + msi);
}

async function exercise(launch, eof) {
  const owned = serverArgs(jar, lab, lab, {}).filter((arg) =>
    arg.startsWith('-Dslimevr.desktop.')
  );
  const child = spawn(
    launch.javaBin,
    [
      ...owned,
      '-cp',
      lab + ';' + (eof ? join(lab, 'outside.jar') : jar),
      'DiagnosticExitSmoke',
      '--pipe',
    ],
    { ...local, env: launch.env }
  );
  let output = '';
  const server = observeServer(child, {
    send: ({ message }) => (output += message),
    fail: () => {},
    quitting: () => eof,
    exited: () => {},
  });
  try {
    const port = await withDeadline(
      Promise.race([
        once(child.stdout, 'data').then(([line]) =>
          Number(line.toString().trim())
        ),
        server.waitForExit().then(() => {
          throw new Error(output);
        }),
      ]),
      10000,
      'Start Java'
    );
    assert.equal(await portAvailable(port), false);
    await guard(installed, 32, eof);
    await guard(separate, 0);
    if (eof) child.stdin.end();
    else server.close();
    await withDeadline(server.waitForExit(), 8000, 'Stop Java');
    assert.equal(child.exitCode, 0, output);
    assert.equal(await portAvailable(port), true);
    await guard(installed, 0, eof);
    console.log(
      'OK  Java busy, isolated directory, released files and port',
      eof ? 'EOF' : 'exit'
    );
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await withDeadline(server.waitForExit(), 3000, 'Test cleanup');
  }
}

try {
  await cp(join(build, 'diagnostics/jre'), jre, { recursive: true });
  await cp(join(build, '../server/desktop/build/libs/slimevr.jar'), jar);
  await cp(jar, join(separate, 'resources/slimevr.jar'));
  // In the EOF case only the JVM itself comes from the target installation.
  await cp(jar, join(lab, 'outside.jar'));
  const clean = await windowsJavaLaunch(resources, true, {
    SystemRoot: process.env.SystemRoot,
    TEMP: lab,
    TMP: lab,
    PATH: join(process.env.SystemRoot, 'System32'),
  });
  assert.equal(clean.javaBin, join(jre, 'bin/java.exe'));
  const inherited = {
    ...process.env,
    JAVA_HOME: jdk,
    JRE_HOME: lab,
    CLASSPATH: 'broken',
    JAVA_TOOL_OPTIONS: '-XX:InvalidOption',
    JDK_JAVA_OPTIONS: '-XX:InvalidOption',
    _JAVA_OPTIONS: '-XX:InvalidOption',
  };
  const launch = await windowsJavaLaunch(resources, true, inherited);
  assert.equal(launch.javaBin, join(jre, 'bin/java.exe'));
  await assert.rejects(windowsJavaLaunch(separate, true, inherited), /内置/);
  const dev = await windowsJavaLaunch(separate, false, inherited);
  assert.equal(dev.javaBin, join(jdk, 'bin/java.exe'));
  await run(
    join(jdk, 'bin/javac.exe'),
    [
      '--release',
      '17',
      '-encoding',
      'UTF-8',
      '-proc:none',
      '-cp',
      jar,
      '-d',
      lab,
      join(build, '../tools/DiagnosticExitSmoke.java'),
    ],
    { ...local, env: dev.env, timeout: 30000 }
  );
  console.log(
    'OK  Real JRE, conflicting Java environment, packaged failure and development fallback'
  );
  await guard(join(lab, 'new install'), 0);
  await guard(installed, 0);
  for (const name of [
    'resources/slimevr.jar',
    'resources/app.asar',
    'Slime Diagnostics.exe',
    'SlimeVR Diagnostics.exe',
    'Tracker Diagnostics.exe',
  ]) {
    const handle = await open(join(installed, name), 'a+');
    try {
      await guard(installed, 32);
      await guard(installed + '\\', 32, true);
    } finally {
      await handle.close();
    }
    await guard(installed, 0);
  }
  console.log(
    'OK  New and idle installations, locks on server, frontend and three executable names'
  );
  // This is a disposable text fixture, never a real uninstaller.
  const uninstaller = join(installed, 'Uninstall.exe');
  await writeFile(uninstaller, 'test fixture', { flag: 'wx' });
  await guard(installed, 0);
  const busy = await open(uninstaller, 'r');
  try {
    await guard(installed, 32);
    await guard(installed, 0, true);
    await guard(separate, 0);
  } finally {
    await busy.close();
  }
  await guard(installed, 0);
  await chmod(uninstaller, 0o444);
  try {
    await guard(installed, 5);
    await guard(installed, 0, true);
    assert.equal(await readFile(uninstaller, 'utf8'), 'test fixture');
  } finally {
    await chmod(uninstaller, 0o666);
  }
  await guard(installed, 0);
  await unlink(uninstaller);
  await guard(installed, 0);
  console.log(
    'OK  NSIS Uninstall.exe busy, read-only, retry and missing file, isolated from MSI'
  );
  await exercise(launch, false);
  await exercise(clean, true);
} finally {
  await rm(lab, { recursive: true, force: true, maxRetries: 5 });
}
