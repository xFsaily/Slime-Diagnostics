import type { DiagnosticDesktopAPI } from '@/diagnostics/desktop-api';

// Keep existing channel names for installed clients. The renderer only receives named methods.
const channels = {
  beginnerUsb: 'beginner-usb',
  beginnerPrepareUf2: 'beginner-prepare-uf2',
  beginnerWriteUf2: 'beginner-write-uf2',
  recordDiagnostic: 'beginner-diagnostic-event',
  exportDiagnostics: 'beginner-diagnostic-export',
  trackerRetention: 'beginner-tracker-retention',
  trackerMonitoring: 'beginner-tracker-monitoring',
  deepCapture: 'beginner-deep-capture',
  deepStorage: 'beginner-deep-storage',
  exportDeepLogs: 'beginner-deep-export',
  trackerLogStorage: 'beginner-tracker-log-storage',
} as const satisfies Record<keyof DiagnosticDesktopAPI, string>;

type Operation = keyof DiagnosticDesktopAPI;
const operations = Object.keys(channels) as Operation[];

export function diagnosticBridge(
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
): DiagnosticDesktopAPI {
  function method<K extends Operation>(key: K) {
    return (...args: Parameters<DiagnosticDesktopAPI[K]>) =>
      invoke(channels[key], ...args) as ReturnType<DiagnosticDesktopAPI[K]>;
  }
  return {
    beginnerUsb: method('beginnerUsb'),
    beginnerPrepareUf2: method('beginnerPrepareUf2'),
    beginnerWriteUf2: method('beginnerWriteUf2'),
    recordDiagnostic: method('recordDiagnostic'),
    exportDiagnostics: method('exportDiagnostics'),
    trackerRetention: method('trackerRetention'),
    trackerMonitoring: method('trackerMonitoring'),
    deepCapture: method('deepCapture'),
    deepStorage: method('deepStorage'),
    exportDeepLogs: method('exportDeepLogs'),
    trackerLogStorage: method('trackerLogStorage'),
  };
}

interface Frame {
  url: string;
}

interface Contents {
  mainFrame: Frame;
  isDestroyed(): boolean;
}

export interface DiagnosticSender {
  sender: Contents;
  senderFrame: Frame | null;
}

export function registerDiagnostics(
  handle: (
    channel: string,
    listener: (event: DiagnosticSender, ...args: unknown[]) => Promise<unknown>
  ) => void,
  current: () => Contents | undefined,
  developmentUrl: string | undefined,
  service: DiagnosticDesktopAPI
) {
  const expected = new URL(developmentUrl ?? 'app://./index.html');
  for (const key of operations) {
    handle(channels[key], async (event, ...args) => {
      const contents = current();
      const frame = event.senderFrame;
      if (
        !contents ||
        contents.isDestroyed() ||
        contents !== event.sender ||
        !frame ||
        frame !== contents.mainFrame
      )
        throw new Error('Unavailable');
      const location = new URL(frame.url);
      if (
        location.protocol !== expected.protocol ||
        location.host !== expected.host ||
        (!developmentUrl && location.pathname !== '/index.html')
      )
        throw new Error('Unavailable');

      // All invocations originate outside this process. Each service validates its own arguments.
      const action = service[key] as (...values: unknown[]) => Promise<unknown>;
      return action(...args);
    });
  }
}
