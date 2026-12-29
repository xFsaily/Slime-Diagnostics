import type { UsbScan, Uf2Response } from '../src/diagnostics/desktop-api';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { parseFirmwareReadout } from '../src/diagnostics/firmware-info';
import { inspectUf2, MAX_UF2_BYTES } from '../src/diagnostics/uf2-firmware';

export { MAX_UF2_BYTES };

interface PreparedFlash {
  token: string;
  expires: number;
  locations: string[];
  serial: string;
  image: Buffer;
  firstAddress: number;
  endAddress: number;
}

export const isComPort = (port: string) => /^COM[1-9]\d*$/.test(port);
export const isBoardSerial = (serial: string) => /^[a-f0-9]{16}$/i.test(serial);

function runPowerShell(
  script: string,
  args: string[],
  timeout: number,
  input?: object
) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        ...args,
      ],
      { timeout, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
    if (input) child.stdin?.on('error', reject);
    child.stdin?.end(input ? JSON.stringify(input) : undefined);
  });
}

export function createDiagnosticsDeviceService(scriptDirectory: string) {
  let prepared: PreparedFlash | undefined;
  let running = false;

  const fail = (status: number, error: string): Uf2Response => ({
    status,
    body: { error },
  });
  async function runUf2Worker<T>(
    mode: 'Identify' | 'Write',
    input: object
  ): Promise<T> {
    const stdout = await runPowerShell(
      join(scriptDirectory, 'diagnostics-uf2.ps1'),
      ['-Mode', mode],
      mode === 'Identify' ? 12000 : 45000,
      input
    );
    return JSON.parse(stdout);
  }

  return {
    async checkUsb(port?: string) {
      if (process.platform !== 'win32')
        throw new Error('USB inspection is only available on Windows');
      if (port !== undefined && !isComPort(port)) throw new Error('Invalid COM port');
      const stdout = await runPowerShell(
        join(scriptDirectory, 'diagnostics-usb.ps1'),
        port ? ['-Port', port] : [],
        16000
      );
      if (!port) return JSON.parse(stdout) as UsbScan;
      const rawOutput: string | null = JSON.parse(stdout);
      return rawOutput ? parseFirmwareReadout(rawOutput) : null;
    },
    async prepareUf2(
      port: string,
      serial: string,
      readImage: () => Promise<Buffer>
    ): Promise<Uf2Response> {
      if (process.platform !== 'win32') return fail(403, 'unavailable');
      if (running) return fail(409, 'busy');
      if (!isComPort(port) || !isBoardSerial(serial)) return fail(400, 'identity');
      running = true;
      try {
        const image = await readImage();
        if (!image.length || image.length > MAX_UF2_BYTES) return fail(400, 'format');
        const inspection = inspectUf2(image);
        if ('error' in inspection) return fail(400, inspection.error);
        const { locations } = await runUf2Worker<{ locations: string[] }>('Identify', {
          port,
          serial,
        });
        prepared = {
          ...inspection,
          image,
          locations,
          serial,
          token: randomUUID(),
          expires: Date.now() + 60000,
        };
        return { status: 200, body: { token: prepared.token } };
      } catch {
        return fail(409, 'identity');
      } finally {
        running = false;
      }
    },
    async writeUf2(token: string): Promise<Uf2Response> {
      if (process.platform !== 'win32') return fail(403, 'unavailable');
      if (running) return fail(409, 'busy');
      if (prepared && prepared.expires <= Date.now()) prepared = undefined;
      if (!prepared || prepared.token !== token) return fail(409, 'identity');
      const { locations, serial, image, firstAddress, endAddress } = prepared;
      prepared = undefined;
      running = true;
      try {
        const result = await runUf2Worker<{ drive: string }>('Write', {
          locations,
          serial,
          firstAddress,
          endAddress,
          firmware: image.toString('base64'),
        });
        return { status: 200, body: result };
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const reason = message.includes('application region')
          ? 'layout'
          : message.includes('No UF2 volume')
            ? 'drive'
            : 'write';
        return fail(409, reason);
      } finally {
        running = false;
      }
    },
  };
}
