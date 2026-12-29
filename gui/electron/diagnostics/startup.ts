import { execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer } from 'node:net';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const desktopPort = 21112;

export function desktopRendererUrl(developmentUrl?: string) {
  const url = new URL(developmentUrl ?? 'app://./index.html');
  url.searchParams.set('ip', '127.0.0.1');
  url.searchParams.set('port', String(desktopPort));
  url.searchParams.set('start', 'home');
  return url.toString();
}

type ExistingWindow = {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
};

export function activateWindow(win: ExistingWindow | null) {
  if (!win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return true;
}

// Electron may receive another launch before the first window exists.
export function claimInstance(
  app: {
    requestSingleInstanceLock(): boolean;
    on(event: 'second-instance', listener: () => void): unknown;
  },
  current: () => ExistingWindow | null,
  queueReopen: () => boolean = () => false
) {
  if (!app.requestSingleInstanceLock()) return null;
  let pending = false;
  app.on('second-instance', () => {
    if (queueReopen()) return;
    pending = !activateWindow(current());
  });
  return () => {
    if (pending) pending = !activateWindow(current());
  };
}

// The renderer may be alive but unable to respond. A second close request
// must not extend the deadline, and an old reply must not cancel a new one.
export function createCloseGuard(fallback: () => void, ms = 2500) {
  let sequence = 0;
  let timer: NodeJS.Timeout | undefined;
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }
  return {
    request(send: (id: number) => void) {
      if (timer) return;
      const id = ++sequence;
      timer = setTimeout(() => {
        cancel();
        fallback();
      }, ms);
      try {
        send(id);
      } catch {
        cancel();
        fallback();
      }
    },
    acknowledge(id: number) {
      if (id === sequence) cancel();
    },
    cancel,
  };
}

// Wait for the temporary socket to close before Java attempts to bind.
export function portAvailable(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') resolve(false);
      else
        reject(
          new Error(
            '无法检查本机端口 ' +
              port +
              '（' +
              err.code +
              '）。请检查系统网络权限或端口保留设置。'
          )
        );
    });
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () =>
      server.close(() => resolve(true))
    );
  });
}

export function listenerPid(rows: string, port: number) {
  for (const row of rows.split('\n')) {
    const [protocol, local, remote, , pid] = row.trim().split(/\s+/);
    if (
      protocol === 'TCP' &&
      ['0.0.0.0', '127.0.0.1', '[::]'].some((ip) => local === ip + ':' + port) &&
      remote?.endsWith(':0') &&
      /^\d+$/.test(pid)
    )
      return pid;
  }
}

async function portOwner(port: number) {
  if (process.platform !== 'win32') return '';
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const opts = { windowsHide: true, timeout: 3000, maxBuffer: 4 * 1024 * 1024 };
  const { stdout } = await run(
    join(system, 'netstat.exe'),
    ['-ano', '-p', 'TCP'],
    opts
  );
  const pid = listenerPid(stdout, port);
  if (!pid) return '';
  const name = await run(
    join(system, 'tasklist.exe'),
    ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'],
    opts
  )
    .then(({ stdout }) => stdout.trim().match(/^"([^"]+)"/)?.[1])
    .catch(() => undefined);
  return '（' + (name ? name + '，' : '') + 'PID ' + pid + '）';
}

export async function checkServerPorts(
  reuse: boolean,
  available = portAvailable,
  owner = portOwner
) {
  for (const [port, label] of [
    [desktopPort, 'Slime Diagnostics（绿色版或安装版）'],
    [21111, 'Slime Diagnostics 开发版'],
    [21110, 'SlimeVR'],
  ] as const) {
    if (await available(port)) continue;
    // Only an explicit CLI request can attach to an existing server.
    if (port === desktopPort && reuse) return 'reuse';
    const processLabel = await owner(port).catch(() => '');
    throw new Error(
      label +
        ' 常用的端口 ' +
        port +
        ' 已被占用' +
        processLabel +
        '。请先退出对应程序，包括系统托盘中的 SlimeVR，再重新打开。本次未启动第二个服务端。'
    );
  }
  return 'start';
}

export function javaMajor(output: string) {
  const match = output.match(
    /^\s*(?:openjdk|java)\s+version\s+"(?:1\.)?(\d+)(?=[".+-])/im
  );
  return match ? Number(match[1]) : undefined;
}

export function javaFailure(code: unknown, output = '') {
  if (typeof code === 'number' && code >>> 0 === 0xc0000142)
    return 'Windows 无法初始化 Java（0xC0000142）。请退出其他 SlimeVR 实例，重启电脑后重试。若仍出现，请检查系统事件日志并修复安装。';
  if (code === 'ENOENT') return '未找到 Java 可执行文件，请检查安装目录的 jre 文件夹。';
  if (code === 'EACCES' || code === 'EPERM')
    return '系统拒绝启动 Java，请检查文件权限及安全软件拦截记录。';
  if (code === 'ETIMEDOUT') return 'Java 启动超时，请检查系统资源和安全软件拦截记录。';
  if (/UnsupportedClassVersionError/i.test(output))
    return 'Java 版本过低，请使用安装包自带的 Java 17 或更高版本。';
  if (/BindException|Address already in use/i.test(output))
    return '服务端绑定端口失败，请退出其他 SlimeVR 实例并检查端口占用。';
  if (/Unable to access jarfile|Invalid or corrupt jarfile/i.test(output))
    return '无法读取 slimevr.jar 或文件损坏，请重新安装。';
  if (/OutOfMemoryError|Could not reserve enough space/i.test(output))
    return 'Java 内存不足，请关闭占用内存较多的程序后重试。';
  return (
    'Java 服务端意外退出（' +
    String(code ?? '未知退出码') +
    '）。请检查日志或重新安装。'
  );
}

async function probeJava(path: string, env?: NodeJS.ProcessEnv) {
  // Read stderr as well as stdout. Older runtimes cannot run a Java 17 probe JAR.
  const { stdout, stderr } = await run(path, ['-version'], {
    env,
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 65536,
  });
  return stdout + '\n' + stderr;
}

// Use the same private environment for the version probe and the actual JVM.
// Windows environment names are case insensitive even in a copied JS object.
export async function windowsJavaLaunch(
  resources: string,
  packaged: boolean,
  inherited: NodeJS.ProcessEnv,
  probe = probeJava
) {
  const home = win32.join(resources, 'jre');
  const embedded = win32.join(home, 'bin', 'java.exe');
  const env: NodeJS.ProcessEnv = {};
  let systemHome: string | undefined;
  for (const [name, value] of Object.entries(inherited)) {
    switch (name.toUpperCase()) {
      case 'JAVA_HOME':
        systemHome = value;
        break;
      case 'JRE_HOME':
      case '_JAVA_OPTIONS':
      case 'JAVA_TOOL_OPTIONS':
      case 'JDK_JAVA_OPTIONS':
      case 'CLASSPATH':
        break;
      default:
        env[name] = value;
    }
  }
  const candidates = [embedded];
  if (!packaged && systemHome)
    candidates.push(win32.join(systemHome, 'bin', 'java.exe'));

  try {
    const javaBin = await chooseJava(candidates, (file) => {
      env.JAVA_HOME = win32.dirname(win32.dirname(file));
      return probe(file, env);
    });
    return { javaBin, env };
  } catch (error) {
    if (!packaged) throw error;
    throw new Error(
      '安装包内置的 Java 无法使用，请修复或重新安装 Slime Diagnostics。无需另装系统 Java。\n' +
        (error instanceof Error ? error.message : String(error)),
      { cause: error }
    );
  }
}

export async function chooseJava(paths: (string | null)[], probe = probeJava) {
  const issues: string[] = [];
  for (const path of new Set(paths)) {
    if (!path) continue;
    try {
      const major = javaMajor(await probe(path));
      if (major && major >= 17) return path;
      issues.push(
        path + ' — ' + (major ? 'Java ' + major + ' 版本过低' : '无法识别 Java 版本')
      );
    } catch (error) {
      const { code, killed } = error as NodeJS.ErrnoException & { killed?: boolean };
      issues.push(path + ' — ' + javaFailure(killed ? 'ETIMEDOUT' : code));
    }
  }
  throw new Error(
    '未找到可用的 Java 17 或更高版本。\n' + issues.slice(0, 4).join('\n')
  );
}

export function serverArgs(
  serverJar: string,
  serverData: string,
  nativeTemp: string,
  options: { steam?: boolean; install?: boolean; noUdev?: boolean }
) {
  const serverArgs = [
    '-Xmx128M',
    '-Dslimevr.desktop.exitOnStdinClose=true',
    `-Dslimevr.dataDir=${serverData}`,
    `-Djava.io.tmpdir=${nativeTemp}`,
    `-Djna.tmpdir=${nativeTemp}`,
    '-Dslimevr.websocket.bind=127.0.0.1',
    `-Dslimevr.websocket.port=${desktopPort}`,
    '-jar',
    serverJar,
  ];
  if (options.steam) serverArgs.push('--steam');
  if (options.install) serverArgs.push('--install');
  if (options.noUdev) serverArgs.push('--no-udev');

  serverArgs.push('run');
  return serverArgs;
}

export function observeServer(
  serverProcess: ChildProcessWithoutNullStreams,
  host: {
    send(event: { type: 'stdout' | 'stderr'; message: string }): void;
    fail(reason: string): void;
    quitting(): boolean;
    exited(code: number | null, signal: NodeJS.Signals | null): void;
  }
) {
  // Only keep a short tail in memory to classify failures. Never show raw JVM output.
  let tail = '';
  serverProcess.stdout?.on('data', (message) => {
    tail = (tail + message.toString()).slice(-8192);
    host.send({ message: message.toString(), type: 'stdout' });
  });

  serverProcess.stderr?.on('data', (message) => {
    tail = (tail + message.toString()).slice(-8192);
    host.send({ message: message.toString(), type: 'stderr' });
  });

  let failureShown = false;
  let closing = false;
  let finished = false;
  const fail = (reason: string) => {
    if (closing || host.quitting() || failureShown) return;
    failureShown = true;
    host.fail(reason);
  };
  const startupTimer = setTimeout(async () => {
    try {
      if (await portAvailable(desktopPort)) {
        fail(
          'Java 启动 30 秒后仍未监听本机端口 ' + desktopPort + '。请检查服务端日志。'
        );
      }
    } catch (error) {
      fail(String(error));
    }
  }, 30000);
  serverProcess.on('error', (err: NodeJS.ErrnoException) => {
    clearTimeout(startupTimer);
    fail(javaFailure(err.code, tail));
  });

  // Unlike exit, close also fires after a failed spawn and after stderr drains.
  const exited = new Promise<void>((resolve) =>
    serverProcess.once('close', (code, signal) => {
      finished = true;
      clearTimeout(startupTimer);
      resolve();
      host.exited(code, signal);
      fail(javaFailure(code ?? signal, tail));
    })
  );

  const running = () =>
    !finished &&
    !!serverProcess.pid &&
    serverProcess.exitCode === null &&
    serverProcess.signalCode === null;
  let forced = false;
  const terminate = () => {
    if (forced || !running()) return;
    forced = true;
    // Never stop other Java processes or an externally managed server.
    serverProcess.kill();
  };
  return {
    close: () => {
      if (closing || !running()) return;
      closing = true;
      clearTimeout(startupTimer);
      const timeout = setTimeout(terminate, 5000);
      void exited.then(() => {
        clearTimeout(timeout);
        serverProcess.stdin.removeListener('error', terminate);
      });
      serverProcess.stdin.once('error', terminate);
      if (serverProcess.stdin.destroyed || serverProcess.stdin.writableEnded) {
        terminate();
        return;
      }
      try {
        serverProcess.stdin.end('exit\n');
      } catch {
        terminate();
      }
    },
    waitForExit: () => exited,
  };
}

// Called after quitting() has been set, which also prevents a late JVM spawn.
export async function stopDesktopServer(
  starting: Promise<ReturnType<typeof observeServer> | undefined>,
  startupPending: () => void
) {
  const stopping = starting.then(
    (server) => {
      server?.close();
      return server;
    },
    () => undefined
  );
  const pending = new Error('Pending startup timeout');
  const server = await withDeadline(stopping, 2000, pending).catch((error) => {
    if (error !== pending) throw error;
    startupPending();
    return undefined;
  });
  if (server) await withDeadline(server.waitForExit(), 8500, 'Java shutdown');
}

// Do not hold Electron's single-instance lock forever if a child or a log
// transport fails to acknowledge shutdown.
export async function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  label: string | Error
) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(typeof label === 'string' ? new Error(label + ' timeout') : label),
          ms
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
