import type { FirmwareInfo } from './firmware-info';

export interface UsbScan {
  ports: string[];
  receiverPorts?: string[];
  drives: string[];
  driveInfo?: { root: string; label?: string; info?: string }[];
}

export type Uf2Response = {
  status: number;
  body: { token?: string; drive?: string; error?: string };
};

export type DeepReport = {
  available: boolean;
  running: boolean;
  error: string;
  path: string;
  bytes: number;
  reports: number;
  frames: number;
  dropped: number;
  elapsed: number;
};

export type TrackerStorageReport = {
  bytes: number;
  files: number;
  removedBytes: number;
  partial: boolean;
};

export type DeepStorageReport = TrackerStorageReport & { ready: number };

// Shared by the renderer, the restricted preload bridge and desktop services.
export interface DiagnosticDesktopAPI {
  beginnerUsb: (port?: string) => Promise<UsbScan | FirmwareInfo | null>;
  beginnerPrepareUf2: (
    port: string,
    serial: string,
    image: Uint8Array
  ) => Promise<Uf2Response>;
  beginnerWriteUf2: (token: string) => Promise<Uf2Response>;
  recordDiagnostic: (event: Record<string, unknown>) => Promise<void>;
  exportDiagnostics: () => Promise<{ name: string; partial: boolean }>;
  trackerRetention: (days?: number) => Promise<number>;
  trackerMonitoring: (enabled?: boolean) => Promise<boolean>;
  deepCapture: (action: 'status' | 'start' | 'stop') => Promise<DeepReport>;
  deepStorage: (action: 'usage' | 'clear') => Promise<DeepStorageReport>;
  exportDeepLogs: () => Promise<{ name: string; files: number }>;
  trackerLogStorage: (action: 'usage' | 'clear') => Promise<TrackerStorageReport>;
}
