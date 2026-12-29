import { app, type BrowserWindow, ipcMain, shell } from 'electron';
import { dirname, join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { findServerJar, resolveJavaLaunch, getServerDataFolder } from '../main/paths';
import { logger } from '../main/logger';
import { options } from '../main/cli';
import { IPC_CHANNELS } from '../shared';
import {
  checkServerPorts,
  observeServer,
  serverArgs,
  desktopRendererUrl,
} from './startup';
import { createDebugLog } from '../../dev/test-debug-log';
import workerPath from '../../dev/test-debug-worker.mjs?modulePath';
import {
  createDiagnosticsDeviceService,
  MAX_UF2_BYTES,
} from '../../dev/diagnostics-device-service';
import { registerDiagnostics } from './bridge';
import { desktopServices } from './services';

const developmentUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;

export function rendererUrl() {
  return desktopRendererUrl(developmentUrl);
}

export function installDiagnostics(
  currentWindow: () => BrowserWindow | null,
  logDirectory: string
) {
  const diagnosticsDeviceService = createDiagnosticsDeviceService(
    app.isPackaged
      ? join(process.resourcesPath, 'diagnostics')
      : join(app.getAppPath(), 'dev')
  );

  const diagnostics = createDebugLog(
    logDirectory,
    'desktop',
    app.isPackaged
      ? workerPath.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
      : workerPath
  );
  registerDiagnostics(
    (channel, listener) => ipcMain.handle(channel, listener),
    () => currentWindow()?.webContents,
    developmentUrl,
    desktopServices(
      diagnosticsDeviceService,
      diagnostics,
      MAX_UF2_BYTES,
      () => app.getPath('downloads'),
      (file) => shell.showItemInFolder(file)
    )
  );

  const record = (entry: Record<string, unknown>) =>
    diagnostics.record(entry).catch(() => {});
  return {
    async start() {
      await record({ event: 'app.started' });
      app.on('render-process-gone', (_, __, details) => {
        void record({
          event: 'app.renderer_exit',
          reason: details.reason,
          code: details.exitCode,
        });
      });
    },
    serverExit(code: number | null, quitting: boolean) {
      void record({
        event: 'app.server_exit',
        code,
        reason: quitting ? 'requested' : 'unexpected',
      });
    },
    stop: () => record({ event: 'app.stopped' }),
  };
}

export async function spawnServer(
  currentWindow: () => BrowserWindow | null,
  quitting: () => boolean,
  diagnostics: ReturnType<typeof installDiagnostics>,
  fail: (reason: string) => void
) {
  if ((await checkServerPorts(Boolean(options.skipServerIfRunning))) === 'reuse') {
    logger.info('Using existing server by explicit CLI request');
    return;
  }
  if (quitting()) return;
  const overrides = ['_JAVA_OPTIONS', 'JAVA_TOOL_OPTIONS'].filter(
    (key) => process.env[key]
  );
  if (process.platform !== 'win32' && overrides.length) {
    throw new Error(
      '检测到可能影响 Java 启动的环境变量 ' +
        overrides.join(', ') +
        '。请清除这些变量后重新启动。'
    );
  }
  const serverJar = findServerJar();
  if (!serverJar)
    throw new Error(
      '未找到 slimevr.jar。请检查安装目录下的 resources 文件夹，或重新安装。'
    );
  const sharedDir = dirname(serverJar);
  const { javaBin, env } = await resolveJavaLaunch(sharedDir);
  if (quitting()) return;

  logger.info({ javaBin, serverJar }, 'Found Java and server jar');

  const serverData = getServerDataFolder();
  const nativeTemp = join(serverData, 'native-temp');
  await mkdir(nativeTemp, { recursive: true });
  if (quitting()) return;
  const serverProcess = spawn(
    javaBin,
    serverArgs(serverJar, serverData, nativeTemp, options),
    {
      cwd: sharedDir,
      windowsHide: true,
      shell: false,
      env,
    }
  );

  return observeServer(serverProcess, {
    send(event) {
      const window = currentWindow();
      if (
        !quitting() &&
        window &&
        !window.isDestroyed() &&
        !window.webContents.isDestroyed()
      ) {
        window.webContents.send(IPC_CHANNELS.SERVER_STATUS, event);
      }
    },
    fail,
    quitting,
    exited(code, signal) {
      diagnostics.serverExit(code, quitting());
      logger.info({ code, signal }, 'Server process exiting');
    },
  });
}
