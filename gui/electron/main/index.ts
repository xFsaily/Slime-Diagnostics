import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  net,
  protocol,
  screen,
  shell,
  type Tray,
} from 'electron';
import { IPC_CHANNELS } from '../shared';
import path, { dirname, join } from 'path';
import open from 'open';
import {
  appIcon,
  createDiagnosticsTray,
  productName,
  promptPortableDriverIfNeeded,
} from '../diagnostics/tray';
import { readFile, stat } from 'fs/promises';
import { pathToFileURL } from 'node:url';
import { getPlatform, handleIpc } from './utils';
import {
  claimInstance,
  createCloseGuard,
  stopDesktopServer,
  withDeadline,
} from '../diagnostics/startup';
import {
  getExeFolder,
  getGuiDataFolder,
  getLogsFolder,
  getServerDataFolder,
  getWindowStateFile,
  portableData,
} from './paths';
import { initStores } from './store';
import { closeLogger, logger } from './logger';
import { installDiagnostics, rendererUrl, spawnServer } from '../diagnostics/desktop';
import { discordPresence } from './presence';
import { options } from './cli';
import { mkdir, writeFile } from 'node:fs/promises';
import { MenuItem } from 'electron/main';

type Stores = Awaited<ReturnType<typeof initStores>>;
let stores: Stores;

// Fixes colors looking washed on linux
// Might affect hdr
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-features', 'WaylandWpColorManagerV1');
  app.commandLine.appendSwitch('force-color-profile', 'srgb');
}

app.setPath('userData', getGuiDataFolder());
app.setPath('sessionData', join(getGuiDataFolder(), 'electron'));
if (portableData) {
  app.setAppLogsPath(getLogsFolder());
  app.setPath('crashDumps', join(portableData, 'crashes'));
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let reopenAfterQuit = false;
const closeGuard = createCloseGuard(() => {
  if (isQuitting) return;
  logger.warn('Window close was not acknowledged, quitting from the main process');
  app.quit();
});
const primaryInstance = claimInstance(
  app,
  () => mainWindow,
  () => {
    if (!isQuitting) return false;
    reopenAfterQuit = true;
    return true;
  }
);
if (!primaryInstance) app.exit(0);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const diagnostics = installDiagnostics(() => mainWindow, getLogsFolder());

handleIpc(IPC_CHANNELS.GH_FETCH, async (e, options) => {
  if (options.type === 'fw-releases') {
    return fetch(
      'https://api.github.com/repos/SlimeVR/SlimeVR-Tracker-ESP/releases'
    ).then((res) => res.json());
  }
  if (options.type === 'asset') {
    if (
      !options.url.startsWith(
        'https://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download'
      )
    )
      return null;
    return fetch(options.url).then((res) => res.json());
  }
});

handleIpc(IPC_CHANNELS.OS_STATS, async () => {
  return {
    type: getPlatform(),
  };
});

handleIpc(IPC_CHANNELS.I18N_OVERRIDE, async () => {
  const overridefile = join(getServerDataFolder(), 'override.ftl');
  const exists = await stat(overridefile)
    .then(() => true)
    .catch(() => false);

  if (!exists) return false;
  return readFile(overridefile, { encoding: 'utf-8' });
});

handleIpc(IPC_CHANNELS.LOG, (e, type, ...args) => {
  let payload: Record<string, unknown> = {};
  const messageParts: unknown[] = [];

  args.forEach((arg) => {
    if (arg instanceof Error) {
      payload.err = arg;
    } else if (typeof arg === 'object' && arg !== null) {
      payload = { ...payload, ...arg };
    } else {
      messageParts.push(arg);
    }
  });

  const msg = messageParts.join(' ');

  switch (type) {
    case 'error':
      logger.error(payload, msg);
      break;
    case 'warn':
      logger.warn(payload, msg);
      break;
    default:
      logger.info(payload, msg);
  }
});

handleIpc(IPC_CHANNELS.OPEN_URL, (e, url) => {
  const allowedUrls = [
    /^steam:\/\//,
    /^ms-settings:network$/,
    /^https:\/\/(?:.+\.)?slimevr\.dev(?:\/.+)?$/,
    /^https:\/\/github\.com\/SlimeVR(?:\/.+)?$/,
    /^https:\/\/discord\.gg\/slimevr$/,
  ];
  if (allowedUrls.find((a) => url.match(a))) open(url);
  else logger.error({ url }, 'attempted to open non-whitelisted URL');
});

handleIpc(IPC_CHANNELS.STORAGE, async (e, { type, method, key, value }) => {
  const store = stores[type];
  if (!store) throw new Error(`Storage type ${type} not found`);

  switch (method) {
    case 'get':
      return store.get(key!);
    case 'set':
      return store.set(key!, value);
    case 'delete':
      return store.delete(key!);
    case 'save':
      return store.save();
  }
});

handleIpc(IPC_CHANNELS.DISCORD_PRESENCE, async (e, options) => {
  if (options.enable) {
    if (!discordPresence.state.ready) await discordPresence.connect();
    discordPresence.updateActivity(options.activity, options.iconText);
  } else if (discordPresence.state.ready) {
    discordPresence.destroy();
  }
});

handleIpc(IPC_CHANNELS.OPEN_FILE, (e, folder) => {
  const requestedPath = path.resolve(folder);

  const isAllowed = [getServerDataFolder(), getGuiDataFolder(), getLogsFolder()].some(
    (parent) => {
      const absoluteParent = path.resolve(parent);
      const relative = path.relative(absoluteParent, requestedPath);
      return !relative.includes('..') && !path.isAbsolute(relative);
    }
  );

  if (isAllowed) {
    shell.openPath(requestedPath);
  } else {
    logger.error({ path: requestedPath }, 'Blocked unauthorized path');
  }
});

handleIpc(IPC_CHANNELS.GET_FOLDER, (e, folder) => {
  switch (folder) {
    case 'config':
      return getGuiDataFolder();
    case 'logs':
      return getLogsFolder();
    case 'exe':
      return getExeFolder();
  }
});

handleIpc(IPC_CHANNELS.IS_STEAM, () => {
  return options.steam;
});

const defaultWindowState: {
  width: number;
  height: number;
  x?: number;
  y?: number;
} = {
  width: 1289.0,
  height: 709.0,
  x: undefined,
  y: undefined,
};

const windowState = await readFile(getWindowStateFile(), {
  encoding: 'utf-8',
})
  .then((data) => JSON.parse(data))
  .catch(() => {
    logger.error('Failed to load window state, using defaults');
    return defaultWindowState;
  });

const MIN_WIDTH = 393;
const MIN_HEIGHT = 667;

function validateWindowState(state: typeof defaultWindowState) {
  if (state.x === undefined || state.y === undefined) {
    return state;
  }

  const displays = screen.getAllDisplays();

  const isVisible = displays.some((display) => {
    return (
      state.x! >= display.bounds.x &&
      state.y! >= display.bounds.y &&
      state.x! + state.width <= display.bounds.x + display.bounds.width &&
      state.y! + state.height <= display.bounds.y + display.bounds.height
    );
  });

  const minWidth = MIN_WIDTH;
  const minHeight = MIN_HEIGHT;

  if (!isVisible || state.width < minWidth || state.height < minHeight) {
    return defaultWindowState;
  }

  return state;
}

const saveWindowState = async () => {
  await mkdir(dirname(getWindowStateFile()), { recursive: true });
  await writeFile(getWindowStateFile(), JSON.stringify(windowState), {
    encoding: 'utf-8',
  });
};

function createWindow() {
  const validatedState = validateWindowState(windowState);

  mainWindow = new BrowserWindow({
    icon: appIcon,
    title: portableData ? productName + ' · 绿色版' : productName,
    width: validatedState.width,
    height: validatedState.height,
    x: validatedState.x,
    y: validatedState.y,
    minHeight: MIN_HEIGHT,
    minWidth: MIN_WIDTH,
    movable: true,
    frame: false,
    roundedCorners: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      devTools: true,
    },
  });

  mainWindow.loadURL(rendererUrl());
  primaryInstance?.();
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('close', (event) => {
    if (isQuitting || !mainWindow) return;
    const contents = mainWindow.webContents;
    if (contents.isDestroyed() || contents.isCrashed() || contents.isLoadingMainFrame())
      return;
    event.preventDefault();
    closeGuard.request((id) => contents.send(IPC_CHANNELS.WINDOW_CLOSE_REQUEST, id));
  });

  mainWindow.on('closed', () => {
    closeGuard.cancel();
    mainWindow = null;
  });

  handleIpc(IPC_CHANNELS.WINDOW_CLOSE_HANDLED, (event, id) => {
    if (event.sender === mainWindow?.webContents) closeGuard.acknowledge(id);
  });

  handleIpc('window-actions', (e, action) => {
    if (isQuitting || mainWindow === null) return;
    switch (action) {
      case 'close':
        app.quit();
        break;
      case 'hide':
        closeGuard.cancel();
        mainWindow.hide();
        break;
      case 'minimize':
        mainWindow.minimize();
        break;
      case 'toggle-maximize':
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
        break;
    }
  });

  handleIpc('open-dialog', (e, options) => dialog.showOpenDialog(options));
  handleIpc('save-dialog', (e, options) => dialog.showSaveDialog(options));

  tray = createDiagnosticsTray(() => mainWindow);

  const updateWindowState = () => {
    if (!mainWindow) return;

    windowState.minimized = mainWindow.isMinimized();
    if (!mainWindow.isMinimized() && !mainWindow.isMaximized()) {
      const bounds = mainWindow.getBounds();
      windowState.width = bounds.width;
      windowState.height = bounds.height;
      windowState.x = bounds.x;
      windowState.y = bounds.y;
    }
  };

  mainWindow.on('move', updateWindowState);
  mainWindow.on('resize', updateWindowState);
  mainWindow.on('minimize', updateWindowState);
  mainWindow.on('maximize', updateWindowState);

  mainWindow.webContents.on('context-menu', (event, params) => {
    const menu = new Menu();

    menu.append(
      new MenuItem({
        label: 'Inspect Element',
        click: () => {
          mainWindow?.webContents.inspectElement(params.x, params.y);
        },
      })
    );

    menu.append(new MenuItem({ type: 'separator' }));
    menu.append(new MenuItem({ label: 'Copy', role: 'copy' }));
    menu.append(new MenuItem({ label: 'Paste', role: 'paste' }));

    if (mainWindow) menu.popup({ window: mainWindow });
  });
}

const createFolders = async () => {
  await mkdir(getServerDataFolder(), { recursive: true });
  await mkdir(getGuiDataFolder(), { recursive: true });
};

app.whenReady().then(async () => {
  if (!primaryInstance) return;
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const filePath = path.normalize(join(__dirname, '../renderer', pathname));
    return net.fetch(pathToFileURL(filePath).toString(), { headers: request.headers });
  });

  try {
    await createFolders();
  } catch (err) {
    logger.error(err, 'Failed to initialize stores');
    dialog.showErrorBox(
      productName,
      'Failed to initialize application storage. Please make sure the application has write permissions to its data folder.'
    );
    app.quit();
    return;
  }

  stores = await initStores();
  await diagnostics.start();
  const failServer = (reason: string) => {
    if (isQuitting) return;
    logger.error(reason);
    dialog.showErrorBox(productName, reason + '\n日志目录：' + getLogsFolder());
    app.quit();
  };
  const starting = spawnServer(
    () => mainWindow,
    () => isQuitting,
    diagnostics,
    failServer
  );

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', async (event) => {
    // Repeated quit requests must not bypass the first asynchronous shutdown.
    event.preventDefault();
    if (isQuitting) return;
    isQuitting = true;
    closeGuard.cancel();
    mainWindow?.hide();
    tray?.destroy();
    tray = null;
    logger.info('App quitting, saving...');
    let failed = false;
    try {
      await stopDesktopServer(starting, () =>
        logger.warn('Startup was still pending on exit, cancelling JVM launch')
      );
    } catch (error) {
      failed = true;
      logger.error(error, 'Server shutdown not confirmed');
      dialog.showErrorBox(
        productName,
        '未能确认本次启动的 Java 服务已退出。请先检查安装目录中的 Java 进程，再尝试重开或升级。'
      );
    }

    try {
      const results = await withDeadline(
        Promise.allSettled([
          diagnostics.stop(),
          stores.settings.save(),
          stores.cache.save(),
          saveWindowState(),
          Promise.resolve().then(() => discordPresence.destroy()),
        ]),
        5000,
        'Save settings'
      );
      for (const result of results) {
        if (result.status === 'rejected' || result.value === false) {
          failed = true;
          logger.error(result, 'Failed to save state on exit');
        }
      }
    } catch (error) {
      failed = true;
      logger.error(error, 'Shutdown cleanup failed');
    } finally {
      await withDeadline(closeLogger(), 2000, 'Log shutdown').catch(() => {});
      if (reopenAfterQuit && !failed) {
        try {
          app.relaunch();
        } catch {
          failed = true;
          dialog.showErrorBox(
            productName,
            '无法自动重新打开，请稍后手动启动 Slime Diagnostics。'
          );
        }
      }
      app.exit(failed ? 1 : 0);
    }
  });

  try {
    await withDeadline(
      starting,
      15000,
      new Error('服务端启动准备超时，请检查本机端口、安装文件及系统权限。')
    );
    if (isQuitting) return;
    createWindow();
    logger.info(productName + ' started!');
    if (portableData) {
      void promptPortableDriverIfNeeded({
        currentWindow: () => mainWindow,
        quitting: () => isQuitting,
        dismissed: () =>
          stores.settings.get<boolean>('portableDriverPromptDismissed') === true,
        dismiss: async () => {
          stores.settings.set('portableDriverPromptDismissed', true);
          await stores.settings.save();
        },
      });
    }
  } catch (error) {
    failServer(error instanceof Error ? error.message : String(error));
  }
});
