import { version, slimevrBaseVersion } from './package.json';
import react from '@vitejs/plugin-react';
import { defineConfig, PluginOption } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import jotaiReactRefresh from 'jotai/babel/plugin-react-refresh';
import { diagnosticsUf2Flash } from './dev/diagnostics-uf2-api';
import { testDebugApi } from './dev/test-debug-api';
import { createDiagnosticsDeviceService, isComPort } from './dev/diagnostics-device-service';

// Detect fluent file changes
export function i18nHotReload(): PluginOption {
  return {
    name: 'i18n-hot-reload',
    handleHotUpdate({ file, server }) {
      if (file.endsWith('.ftl')) {
        console.log('Fluent files updated');
        server.hot.send({
          type: 'custom',
          event: 'locales-update',
        });
      }
    },
  };
}

function diagnosticsUsbCheck(): PluginOption {
  const service = createDiagnosticsDeviceService(
    fileURLToPath(new URL('./dev/', import.meta.url))
  );
  const worktree = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  return {
    name: 'diagnostics-usb-check',
    configureServer(server) {
      server.middlewares.use('/api/beginner/status', (req, res, next) => {
        if (req.method !== 'GET') return next();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ worktree }));
      });
      server.middlewares.use('/api/beginner/usb', async (req, res, next) => {
        if (req.method !== 'GET' || !req.url) return next();
        const port = new URL(req.url, 'http://localhost').searchParams.get('port');
        if (port !== null && !isComPort(port)) {
          res.statusCode = 400;
          res.end();
          return;
        }
        if (process.platform !== 'win32') {
          res.statusCode = 501;
          res.end();
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        try {
          res.end(JSON.stringify(await service.checkUsb(port ?? undefined)));
        } catch {
          res.statusCode = 503;
          res.end('{}');
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  define: {
    __VERSION_TAG__: JSON.stringify(version),
    __SLIMEVR_BASE_VERSION__: JSON.stringify(slimevrBaseVersion),
  },
  plugins: [
    react({
      babel: { plugins: command === 'serve' ? [jotaiReactRefresh] : [] },
    }),
    i18nHotReload(),
    diagnosticsUsbCheck(),
    diagnosticsUf2Flash(),
    testDebugApi(fileURLToPath(new URL('../.beginner-data/logs/', import.meta.url))),
    visualizer() as PluginOption,
  ],
  build: {
    target: 'es2022',
    emptyOutDir: true,

    commonjsOptions: {
      include: [/solarxr-protocol/, /node_modules/],
    },

    sourcemap: true,
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'es2022',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      'solarxr-protocol': fileURLToPath(
        new URL(
          '../solarxr-protocol/protocol/typescript/src/all_generated.ts',
          import.meta.url
        )
      ),
    },
  },
  css: {
    preprocessorOptions: {
      scss: {
        api: 'modern',
      },
    },
  },
}));
