import type { IncomingMessage } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { PluginOption } from 'vite';
import { MAX_UF2_BYTES } from '../src/diagnostics/uf2-firmware';
import { createDiagnosticsDeviceService } from './diagnostics-device-service';

async function readImage(request: IncomingMessage) {
  const length = Number(request.headers['content-length']);
  if (!Number.isInteger(length) || length <= 0 || length > MAX_UF2_BYTES) {
    throw new Error('Invalid UF2 upload length');
  }
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of request) {
    received += chunk.length;
    if (received > length) throw new Error('Invalid UF2 upload length');
    chunks.push(chunk);
  }
  if (received !== length) throw new Error('Incomplete UF2 upload');
  return Buffer.concat(chunks, received);
}

export function diagnosticsUf2Flash(): PluginOption {
  const service = createDiagnosticsDeviceService(
    fileURLToPath(new URL('.', import.meta.url))
  );
  return {
    name: 'diagnostics-uf2-flash',
    configureServer(server) {
      server.middlewares.use('/api/beginner/uf2', async (req, res) => {
        const respond = (status: number, payload: object) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(payload));
        };
        const host = req.headers.host;
        if (
          process.platform !== 'win32' ||
          req.method !== 'POST' ||
          !host ||
          !/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) ||
          req.headers.origin !== `http://${host}` ||
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
            req.socket.remoteAddress ?? ''
          )
        ) {
          respond(403, { error: 'unavailable' });
          return;
        }
        const url = new URL(req.url ?? '/', `http://${host}`);
        if (url.pathname === '/prepare') {
          if (req.headers['content-type'] !== 'application/octet-stream') {
            respond(400, { error: 'identity' });
            return;
          }
          const result = await service.prepareUf2(
            url.searchParams.get('port') ?? '',
            url.searchParams.get('serial') ?? '',
            () => readImage(req)
          );
          respond(result.status, result.body);
        } else if (url.pathname === '/write') {
          const result = await service.writeUf2(url.searchParams.get('token') ?? '');
          respond(result.status, result.body);
        } else {
          respond(404, { error: 'unavailable' });
        }
      });
    },
  };
}
