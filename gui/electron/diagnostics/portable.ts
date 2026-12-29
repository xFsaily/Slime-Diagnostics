import { existsSync, mkdirSync, mkdtempSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

// The ZIP alone carries this marker. Neither the working directory nor an
// existing profile next to the executable can switch an installed build.
export function portableDirectory(packaged: boolean, resources: string) {
  if (!packaged || !existsSync(join(resources, 'portable.flag'))) return undefined;
  const data = join(dirname(resources), 'data');
  mkdirSync(data, { recursive: true });
  // Test actual write access before Electron or either logger starts.
  rmdirSync(mkdtempSync(join(data, '.write-')));
  return data;
}

export function portableJavaEnv(inherited: NodeJS.ProcessEnv, manual = false) {
  const env = { ...inherited };
  for (const name of Object.keys(env)) {
    if (name.toUpperCase() === 'SLIME_SERVER_DISABLE_INSTALLER') delete env[name];
  }
  if (!manual) env.SLIME_SERVER_DISABLE_INSTALLER = '1';
  return env;
}

export function driverResult(stdout: string) {
  return /^SLIMEVR_DRIVER_RESULT=([^\r\n]+)$/m.exec(stdout)?.[1];
}

export function shouldPromptDriverSetup(stdout: string, dismissed: boolean) {
  return !dismissed && driverResult(stdout) === 'driver missing';
}

export function driverFeedback(stdout: string, remove: boolean) {
  switch (driverResult(stdout)) {
    case 'adddriver verified':
      if (!remove) return '已注册本目录的驱动。请重新启动 SteamVR。';
      break;
    case 'removedriver verified':
      if (remove) return '已取消本目录的驱动注册，其他驱动保持不变。';
      break;
    case 'no registration for this application':
      return '此目录没有注册过驱动，无需取消。';
    case 'using SteamVR drivers folder':
    case 'driver already installed':
      return '已有 SlimeVR 驱动，无需重复注册。';
    case 'driver installed more than once':
      return '找到多个 SlimeVR 驱动。请先在 SteamVR 中检查重复的驱动。';
    case 'OpenVR paths not initialized':
    case 'runtime unavailable':
    case 'SteamVR unavailable':
      return '请先安装并启动一次 SteamVR，退出 SteamVR 后重试。';
    case 'incomplete driver':
      return '驱动文件不完整，请重新解压整个 ZIP。';
  }
  return '未能确认操作结果。请退出 SteamVR，检查目录权限和驱动文件后重试。';
}
