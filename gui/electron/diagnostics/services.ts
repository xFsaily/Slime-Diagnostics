import { constants, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DiagnosticDesktopAPI } from '@/diagnostics/desktop-api';
import type { createDebugLog } from '../../dev/test-debug-log';
import type { createDiagnosticsDeviceService } from '../../dev/diagnostics-device-service';
import { saveDeepArchive } from '../../dev/deep-archive.mjs';

export function desktopServices(
  devices: ReturnType<typeof createDiagnosticsDeviceService>,
  logs: ReturnType<typeof createDebugLog>,
  maxImageBytes: number,
  downloads: () => string,
  reveal: (file: string) => void
): DiagnosticDesktopAPI {
  return {
    async beginnerUsb(port) {
      if (port !== undefined && typeof port !== 'string')
        throw new Error('Invalid COM port');
      return devices.checkUsb(port);
    },
    async beginnerPrepareUf2(port, serial, image) {
      if (typeof port !== 'string' || typeof serial !== 'string') {
        return { status: 400, body: { error: 'identity' } };
      }
      if (
        !(image instanceof Uint8Array) ||
        !image.length ||
        image.length > maxImageBytes
      ) {
        return { status: 400, body: { error: 'format' } };
      }
      return devices.prepareUf2(port, serial, async () => Buffer.from(image));
    },
    beginnerWriteUf2: (token) =>
      devices.writeUf2(typeof token === 'string' ? token : ''),
    recordDiagnostic: async (entry) => {
      await logs.record(entry);
    },
    trackerMonitoring: (enabled) => logs.trackerMonitoring(enabled),
    trackerRetention: (days) => logs.trackerRetention(days),
    trackerLogStorage: (action) => logs.trackerLogStorage(action),
    deepCapture: (action) => logs.deepCapture(action),
    deepStorage: (action) => logs.deepStorage(action),
    exportDeepLogs: () =>
      logs.withDeepArchive(async (name, files, stream) => {
        const destination = join(downloads(), name);
        await saveDeepArchive(destination, stream);
        reveal(destination);
        return { name, files };
      }),
    exportDiagnostics: () =>
      logs.withArchive(async (file, name, partial) => {
        const destination = join(downloads(), name);
        await copyFile(file, destination, constants.COPYFILE_EXCL);
        reveal(destination);
        return { name, partial };
      }),
  };
}
