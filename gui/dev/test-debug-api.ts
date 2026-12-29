import type { PluginOption } from 'vite';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';
import { createDebugLog } from './test-debug-log';

export function testDebugApi(logs: string): PluginOption {
  return {
    name: 'diagnostics-test-debug',
    configureServer(server) {
      const service = createDebugLog(
        logs,
        'preview',
        join(server.config.root, 'dev', 'test-debug-worker.mjs')
      );
      server.middlewares.use('/api/beginner/diagnostics', async (req, res) => {
        const host = req.headers.host;
        res.setHeader('Cache-Control', 'no-store');
        if (
          req.method !== 'POST' ||
          !host ||
          !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
          req.headers.origin !== 'http://' + host ||
          req.headers['content-type'] !== 'application/json' ||
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
            req.socket.remoteAddress ?? ''
          )
        ) {
          res.statusCode = 403;
          res.end();
          return;
        }
        try {
          if (req.url === '/deep-export') {
            await service.withDeepArchive(async (name, files, stream) => {
              res.setHeader('Content-Type', 'application/zip');
              res.setHeader(
                'Content-Disposition',
                'attachment; filename="' + name + '"'
              );
              res.setHeader('X-Deep-Files', String(files));
              await pipeline(stream, res);
            });
            return;
          }
          if (req.url === '/export') {
            await service.withArchive(async (path, name, partial) => {
              res.setHeader('Content-Type', 'application/zip');
              res.setHeader(
                'Content-Disposition',
                'attachment; filename="' + name + '"'
              );
              res.setHeader('X-Partial', partial ? '1' : '0');
              await pipeline(createReadStream(path), res);
            });
            return;
          }
          if (
            req.url !== '/event' &&
            req.url !== '/retention' &&
            req.url !== '/monitoring' &&
            req.url !== '/deep-capture' &&
            req.url !== '/deep-storage' &&
            req.url !== '/tracker-storage'
          ) {
            res.statusCode = 404;
            res.end();
            return;
          }
          const size = Number(req.headers['content-length']);
          if (!Number.isInteger(size) || size <= 0 || size > 4096) {
            res.statusCode = 400;
            res.end();
            return;
          }
          req.setEncoding('utf8');
          let body = '';
          for await (const chunk of req) body += chunk;
          const data = JSON.parse(body);
          if (req.url === '/deep-capture') {
            const report = await service.deepCapture(data?.action);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(report));
            return;
          }
          if (req.url === '/monitoring') {
            if (!data || typeof data !== 'object' || Array.isArray(data))
              throw new RangeError('Invalid monitoring request');
            const enabled = await service.trackerMonitoring(data.enabled);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ enabled }));
            return;
          }
          if (req.url === '/tracker-storage' || req.url === '/deep-storage') {
            const report =
              req.url === '/deep-storage'
                ? await service.deepStorage(data?.action)
                : await service.trackerLogStorage(data?.action);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(report));
            return;
          }
          if (req.url === '/retention') {
            if (!data || typeof data !== 'object' || Array.isArray(data)) {
              res.statusCode = 400;
              res.end();
              return;
            }
            const days = await service.trackerRetention(data.days);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ days }));
            return;
          }
          await service.record(data);
          res.statusCode = 204;
          res.end();
        } catch (error) {
          if (res.headersSent || res.destroyed) {
            res.destroy();
            return;
          }
          res.statusCode =
            error instanceof RangeError || error instanceof SyntaxError ? 400 : 500;
          res.end();
        }
      });
    },
  };
}
