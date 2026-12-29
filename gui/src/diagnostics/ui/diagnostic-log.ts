import type { FirmwareInfo } from '@/diagnostics/firmware-info';

export {
  diagnostic,
  deepCapture,
  deepStorage,
  exportDeepLogs,
  trackerLogStorage,
  trackerMonitoring,
  trackerRetention,
  exportDiagnostics,
} from '@/diagnostics/client';
export type {
  TrackerStorageReport,
  DeepStorageReport,
  DeepReport,
} from '@/diagnostics/desktop-api';

export function firmwareFields(fields?: FirmwareInfo | null) {
  const duration = fields?.uptime?.match(/^(\d+):(\d{2}):(\d{2})$/);
  return {
    uptimeSeconds: duration
      ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
      : undefined,
    version: fields?.firmware,
    target: fields?.target,
    hardwareId: fields?.deviceAddress,
    imu: fields?.imu?.split('|')[0].trim(),
  };
}
