import { parentPort, workerData } from 'node:worker_threads';
import { createDebugLog } from './test-debug-log.ts';

// Dedicated entry point for both the preview server and the Electron main process.
const { logs, source, output } = workerData;
const service = createDebugLog(logs, source);
async function exportToFile() {
  try {
    const { name, partial } = await service.archive((part) =>
      output.writeFile(part)
    );
    parentPort.postMessage({ name, partial });
  } finally {
    await output.close();
  }
}
await exportToFile();
