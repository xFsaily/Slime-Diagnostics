import {
  app,
  type BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  shell,
  Tray,
} from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { portableData, resolveJavaLaunch } from '../main/paths';
import { driverFeedback, portableJavaEnv, shouldPromptDriverSetup } from './portable';
import { slimevrBaseVersion } from '../../package.json';
import { getPlatform } from '../main/utils';
import { activateWindow } from './startup';
import appIcon from '../resources/icons/icon.png?asset';
import trayIcon from '../resources/icons/32x32.png?asset';
import appleTrayIcon from '../resources/icons/Square30x30Logo.png?asset';

export const productName = 'Slime Diagnostics';
export { appIcon };

const driverDialogTitle = 'Slime Diagnostics · SteamVR';
let changingDriver = false;
let promptingDriver = false;

function showPortableDialog(
  window: BrowserWindow | null,
  options: Electron.MessageBoxOptions
) {
  return window && !window.isDestroyed() && window.isVisible()
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options);
}

async function runPortableDriverJar(
  flag: '--install' | '--remove-bundled-driver' | '--check-bundled-driver',
  manual: boolean
) {
  const resources = process.resourcesPath;
  const { javaBin, env } = await resolveJavaLaunch(resources);
  const { stdout } = await promisify(execFile)(
    javaBin,
    ['-jar', join(resources, 'slimevr.jar'), flag],
    {
      env: portableJavaEnv(env, manual),
      cwd: resources,
      windowsHide: true,
      timeout: 20000,
    }
  );
  return stdout;
}

async function runPortableDriverAction(remove: boolean, window: BrowserWindow | null) {
  try {
    const stdout = await runPortableDriverJar(
      remove ? '--remove-bundled-driver' : '--install',
      true
    );
    await showPortableDialog(window, {
      title: driverDialogTitle,
      message: driverFeedback(stdout, remove),
    });
  } catch {
    dialog.showErrorBox(
      driverDialogTitle,
      '无法完成驱动操作。请退出 SteamVR，确认 ZIP 已完整解压。'
    );
  }
}

async function portableDriver(
  remove: boolean,
  currentWindow: () => BrowserWindow | null
) {
  if (!portableData || changingDriver || promptingDriver) return;
  changingDriver = true;
  try {
    const action = remove ? '取消注册' : '注册驱动';
    const answer = await showPortableDialog(currentWindow(), {
      type: 'question',
      title: driverDialogTitle,
      message: remove ? '取消注册当前绿色版的驱动？' : '使用此目录中的 SteamVR 驱动？',
      detail: remove
        ? '请先退出 SteamVR。只移除当前目录的登记，不会删除驱动文件。'
        : '只做硬件测试无需注册。请先退出 SteamVR，确认程序目录不会移动。已有同名驱动时会保留原驱动；日后改用官方 SlimeVR、移动或删除本目录前请先取消注册。',
      buttons: [action, '返回'],
      defaultId: 1,
      cancelId: 1,
    });
    if (answer.response !== 0) return;
    await runPortableDriverAction(remove, currentWindow());
  } finally {
    changingDriver = false;
  }
}

export async function promptPortableDriverIfNeeded(options: {
  currentWindow: () => BrowserWindow | null;
  quitting: () => boolean;
  dismissed: () => boolean;
  dismiss: () => Promise<void>;
}) {
  if (
    !portableData ||
    options.quitting() ||
    options.dismissed() ||
    changingDriver ||
    promptingDriver
  ) {
    return;
  }
  promptingDriver = true;
  let shouldRegister = false;
  try {
    const stdout = await runPortableDriverJar('--check-bundled-driver', false);
    if (
      options.quitting() ||
      changingDriver ||
      !shouldPromptDriverSetup(stdout, options.dismissed())
    ) {
      return;
    }
    const answer = await showPortableDialog(options.currentWindow(), {
      type: 'info',
      title: driverDialogTitle,
      message: '未检测到 SteamVR 中的 SlimeVR 驱动',
      detail:
        '检测到电脑已安装 SteamVR，但尚未注册 SlimeVR 驱动。\n\n' +
        '• 只测开发板、查串口或刷固件无需注册。选「暂不注册」只跳过这次，下次启动时若仍缺少驱动，会再次提醒。\n' +
        '• 选「以后不再提醒」会将选择保存在 data 文件夹，之后仍可从托盘手动注册。\n' +
        '• 如需使用动捕，请先退出 SteamVR，再点「现在注册驱动」，完成后重启 SteamVR。\n' +
        '• 以后改用官方 SlimeVR，或移动、删除本文件夹前，请先退出 SteamVR 并在托盘点「取消注册」。',
      buttons: ['现在注册驱动', '暂不注册', '以后不再提醒'],
      defaultId: 1,
      cancelId: 1,
    });
    if (options.quitting()) return;
    if (answer.response === 0) {
      shouldRegister = true;
    } else if (answer.response === 2) {
      await options.dismiss();
    }
  } catch {
    // Startup check is purely advisory and must never block the app.
  } finally {
    promptingDriver = false;
  }
  if (shouldRegister && !options.quitting() && !changingDriver) {
    changingDriver = true;
    try {
      await runPortableDriverAction(false, options.currentWindow());
    } finally {
      changingDriver = false;
    }
  }
}

export function createDiagnosticsTray(currentWindow: () => BrowserWindow | null) {
  const icon = nativeImage.createFromPath(
    getPlatform() === 'macos' ? appleTrayIcon : trayIcon
  );
  const tray = new Tray(icon);
  tray.setToolTip(portableData ? productName + ' · 绿色版' : productName);
  tray.on('click', () => {
    activateWindow(currentWindow());
  });
  const isChinese = app.getLocale().startsWith('zh');
  const dataDirectory = portableData;
  const portableItems: Electron.MenuItemConstructorOptions[] = dataDirectory
    ? [
        {
          label: '打开绿色版数据目录',
          click: () => void shell.openPath(dataDirectory),
        },
        {
          label: 'SteamVR 驱动',
          submenu: [
            {
              label: '注册驱动…',
              click: () => void portableDriver(false, currentWindow),
            },
            {
              label: '取消注册…',
              click: () => void portableDriver(true, currentWindow),
            },
          ],
        },
        { type: 'separator' },
      ]
    : [];
  const contextMenu = Menu.buildFromTemplate([
    {
      label: isChinese ? '显示窗口' : 'Show',
      click: () => {
        activateWindow(currentWindow());
      },
    },
    {
      label: isChinese ? '隐藏到托盘' : 'Hide',
      click: () => {
        currentWindow()?.hide();
      },
    },
    ...portableItems,
    {
      label: (isChinese ? '关于 ' : 'About ') + productName,
      click: () => {
        const description = isChinese
          ? '第三方调试版，基于 SlimeVR ' + slimevrBaseVersion
          : 'Third-party diagnostics edition based on SlimeVR ' + slimevrBaseVersion;
        void dialog.showMessageBox({
          type: 'info',
          title: productName,
          message: productName,
          icon: appIcon,
          detail: `${description}\n${app.getVersion()}`,
        });
      },
    },
    { type: 'separator' },
    { label: isChinese ? '退出' : 'Quit', click: () => app.quit() },
  ]);
  tray.setContextMenu(contextMenu);
  return tray;
}
