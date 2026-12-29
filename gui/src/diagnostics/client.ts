import { fileSave } from 'browser-fs-access';
import { createDiagnosticClient } from './platform';

export const openLogFolder = window.electronAPI?.openLogsFolder;

export const {
  getUsbResult,
  postUf2,
  diagnostic,
  deepCapture,
  deepStorage,
  exportDeepLogs,
  trackerLogStorage,
  trackerMonitoring,
  trackerRetention,
  exportDiagnostics,
} = createDiagnosticClient({
  desktop: window.electronAPI,
  fetch: (input, init) => window.fetch(input, init),
  saveStream: (response, fileName) =>
    fileSave(response, { fileName, extensions: ['.zip'] }),
  async saveDownload(response, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  },
});
