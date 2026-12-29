import type {
  DiagnosticDesktopAPI,
  DeepReport,
  DeepStorageReport,
  TrackerStorageReport,
} from './desktop-api';

interface Platform {
  desktop?: DiagnosticDesktopAPI;
  fetch: typeof fetch;
  saveStream(
    response: Response,
    fileName: string
  ): Promise<{ name: string } | null | undefined>;
  saveDownload(response: Response, name: string): Promise<void>;
}

// Choose one transport per session. A failed desktop operation must never be retried over HTTP.
export function createDiagnosticClient({
  desktop,
  fetch,
  saveStream,
  saveDownload,
}: Platform) {
  async function getUsbResult<T>(port?: string): Promise<T> {
    if (desktop) {
      return (await desktop.beginnerUsb(port)) as T;
    }
    const query = port ? `?${new URLSearchParams({ port })}` : '';
    const res = await fetch(`/api/beginner/usb${query}`, {
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) throw new Error(`USB check failed: ${res.status}`);
    return res.json();
  }

  async function postUf2<T>(
    endpoint: 'prepare' | 'write',
    params: Record<string, string>,
    file?: File
  ): Promise<T> {
    if (endpoint === 'prepare' && !file) throw new Error('format');
    if (desktop) {
      const result =
        endpoint === 'prepare' && file
          ? await desktop.beginnerPrepareUf2(
              params.port,
              params.serial,
              new Uint8Array(await file.arrayBuffer())
            )
          : await desktop.beginnerWriteUf2(params.token);
      if (result.status >= 400) throw new Error(result.body.error ?? 'unavailable');
      return result.body as T;
    }
    const response = await fetch(
      `/api/beginner/uf2/${endpoint}?${new URLSearchParams(params)}`,
      {
        method: 'POST',
        headers: file ? { 'Content-Type': 'application/octet-stream' } : undefined,
        body: file,
        signal: AbortSignal.timeout(endpoint === 'prepare' ? 15000 : 48000),
      }
    );
    let json: T & { error?: string };
    try {
      json = await response.json();
    } catch {
      throw new Error('unavailable');
    }
    if (!response.ok) throw new Error(json.error ?? 'unavailable');
    return json;
  }

  let pending = Promise.resolve();
  let missed = false;
  const url = '/api/beginner/diagnostics/';
  const headers = { 'Content-Type': 'application/json' };

  // Keep diagnostics off the serial/RF control path, in order, and flush before export.
  function diagnostic(event: string, details: Record<string, unknown> = {}) {
    const entry = { event, ...details };
    pending = pending
      .then(async () => {
        if (desktop) {
          await desktop.recordDiagnostic(entry);
          return;
        }
        const result = await fetch(url + 'event', {
          method: 'POST',
          headers,
          body: JSON.stringify(entry),
          keepalive: true,
          signal: AbortSignal.timeout(4000),
        });
        if (!result.ok) throw new Error('Diagnostic event failed');
      })
      .catch(() => {
        missed = true;
      });
  }

  async function deepCapture(action: 'status' | 'start' | 'stop'): Promise<DeepReport> {
    if (desktop) return desktop.deepCapture(action);
    const response = await fetch(url + 'deep-capture', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout(8500),
    });
    if (!response.ok) throw new Error('Capture unavailable');
    return response.json();
  }

  async function deepStorage(action: 'usage' | 'clear'): Promise<DeepStorageReport> {
    if (desktop) return desktop.deepStorage(action);
    const response = await fetch(url + 'deep-storage', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout(action === 'clear' ? 30000 : 5000),
    });
    if (!response.ok) throw new Error('Deep log storage unavailable');
    return response.json();
  }

  async function exportDeepLogs() {
    if (desktop) return desktop.exportDeepLogs();
    const response = await fetch(url + 'deep-export', {
      method: 'POST',
      headers,
      body: '{}',
    });
    if (!response.ok) throw new Error('Deep export failed');
    const fileName =
      response.headers
        .get('Content-Disposition')
        ?.match(/filename="([\w.-]+\.zip)"/)?.[1] ?? 'Slime-Diagnostics-Deep.zip';
    try {
      // Stream directly into the selected file on Edge, including multi-GB captures.
      const handle = await saveStream(response, fileName);
      return {
        name: handle?.name ?? fileName,
        files: Number(response.headers.get('X-Deep-Files')),
      };
    } catch (error) {
      await response.body?.cancel().catch(() => undefined);
      if (error instanceof Error && error.name === 'AbortError') return;
      throw error;
    }
  }

  async function trackerLogStorage(
    action: 'usage' | 'clear'
  ): Promise<TrackerStorageReport> {
    if (desktop) return desktop.trackerLogStorage(action);
    const response = await fetch(url + 'tracker-storage', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout(action === 'clear' ? 30000 : 5000),
    });
    if (!response.ok) throw new Error('Tracker log storage unavailable');
    return response.json();
  }

  async function trackerMonitoring(enabled?: boolean): Promise<boolean> {
    if (desktop) return desktop.trackerMonitoring(enabled);
    const response = await fetch(url + 'monitoring', {
      method: 'POST',
      headers,
      body: JSON.stringify({ enabled }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error('Tracker monitoring unavailable');
    const data = await response.json();
    if (typeof data.enabled !== 'boolean')
      throw new Error('Invalid monitoring response');
    return data.enabled;
  }

  async function trackerRetention(days?: number): Promise<number> {
    if (desktop) return desktop.trackerRetention(days);
    const response = await fetch(url + 'retention', {
      method: 'POST',
      headers,
      body: JSON.stringify({ days }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error('Tracker retention unavailable');
    const result = await response.json();
    if (!Number.isInteger(result.days) || result.days < 1)
      throw new Error('Invalid tracker retention');
    return result.days;
  }

  async function exportDiagnostics() {
    await pending;
    if (desktop) {
      const { name, partial } = await desktop.exportDiagnostics();
      return { name, partial: partial || missed };
    }
    const response = await fetch(url + 'export', {
      method: 'POST',
      headers,
      body: '{}',
      signal: AbortSignal.timeout(600000),
    });
    if (!response.ok || response.headers.get('Content-Type') !== 'application/zip')
      throw new Error('Cannot export diagnostics');
    const name =
      response.headers
        .get('Content-Disposition')
        ?.match(/filename="([\w.-]+\.zip)"/)?.[1] ?? 'Slime-Diagnostics.zip';
    await saveDownload(response, name);
    return { name, partial: missed || response.headers.get('X-Partial') === '1' };
  }

  return {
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
  };
}
