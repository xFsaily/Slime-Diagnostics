import { app, dialog } from 'electron';
import path, { join } from 'node:path';
import { getPlatform } from './utils';
import { glob } from 'glob';
import { chooseJava, windowsJavaLaunch } from '../diagnostics/startup';
import { existsSync } from 'node:fs';
import { options } from './cli';
import { portableDirectory, portableJavaEnv } from '../diagnostics/portable';

const javaBin = getPlatform() === 'windows' ? 'java.exe' : 'java';
export const CONFIG_IDENTIFIER = 'dev.slimevr.SlimeVR.Beginner';

export const portableData = (() => {
  if (process.platform !== 'win32') return undefined;
  try {
    return portableDirectory(app.isPackaged, process.resourcesPath);
  } catch {
    dialog.showErrorBox(
      'Slime Diagnostics',
      '绿色版无法写入 data 文件夹。请先完整解压到有写入权限的目录，再运行程序。'
    );
    app.exit(1);
    throw new Error('Portable data directory unavailable');
  }
})();

function customDataFolder() {
  if (portableData) return portableData;
  const directory = app.commandLine.getSwitchValue('user-data-dir');
  return directory ? path.resolve(directory) : undefined;
}

export const getGuiDataFolder = () => {
  const directory = customDataFolder();
  if (directory) return directory;
  const platform = getPlatform();

  switch (platform) {
    case 'linux':
      if (process.env['XDG_DATA_HOME'])
        return join(process.env['XDG_DATA_HOME'], CONFIG_IDENTIFIER);
      return join(app.getPath('home'), '.local/share', CONFIG_IDENTIFIER);
    case 'windows':
      return join(app.getPath('appData'), CONFIG_IDENTIFIER);
    case 'macos':
      return join(
        app.getPath('home'),
        'Library/Application Support',
        CONFIG_IDENTIFIER
      );
    case 'unknown':
      throw 'error';
  }
};

export const getServerDataFolder = () => {
  const directory = customDataFolder();
  if (directory) return directory;
  const platform = getPlatform();

  switch (platform) {
    case 'linux':
    case 'windows':
    case 'macos':
      return join(app.getPath('appData'), CONFIG_IDENTIFIER);
    case 'unknown':
      throw 'error';
  }
};

export const getLogsFolder = () => {
  return join(getGuiDataFolder(), 'logs');
};

export const getExeFolder = () => {
  return path.dirname(app.getPath('exe'));
};

export const getWindowStateFile = () =>
  join(getServerDataFolder(), '.window-state.json');

const localJavaBin = (sharedDir: string) => {
  const platform = getPlatform();
  switch (platform) {
    case 'macos':
      return join(sharedDir, '../../../../jre/Contents/Home/bin', javaBin);
    default:
      return join(sharedDir, 'jre/bin', javaBin);
  }
};

const javaHomeBin = () => {
  const javaHome = process.env['JAVA_HOME'];
  if (!javaHome) return null;
  const javaHomeJre = join(javaHome, 'bin', javaBin);
  return javaHomeJre;
};

export const resolveJavaLaunch = async (sharedDir: string) => {
  if (getPlatform() === 'windows') {
    // --path may select a JAR, but never an alternate runtime in an installed app.
    return windowsJavaLaunch(
      app.isPackaged ? process.resourcesPath : sharedDir,
      app.isPackaged,
      {
        ...(portableData ? portableJavaEnv(process.env) : process.env),
        APPDATA: app.getPath('appData'),
      }
    );
  }
  const paths = [localJavaBin(sharedDir), javaHomeBin()];
  paths.push(
    ...(await glob('/usr/lib/jvm/*/bin/' + javaBin)),
    ...(await glob('/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/' + javaBin))
  );
  return { javaBin: await chooseJava(paths), env: process.env };
};

export const findServerJar = () => {
  const paths = [
    options.path ? path.resolve(options.path) : undefined,
    app.isPackaged ? path.resolve(process.resourcesPath) : undefined,
    // AppImage passes the fakeroot in `APPDIR` env var.
    process.env['APPDIR']
      ? path.resolve(join(process.env['APPDIR'], 'usr/share/slimevr/'))
      : undefined,
    path.dirname(app.getPath('exe')),
    // For flatpack container
    path.resolve('/app/share/slimevr/'),
    path.resolve('/usr/share/slimevr/'),

    // For macos on steam
    path.resolve(`${app.getPath('exe')}/../../../../`),
  ];
  return paths
    .filter((p) => !!p)
    .map((p) => join(p!, 'slimevr.jar'))
    .find((p) => existsSync(p));
};
