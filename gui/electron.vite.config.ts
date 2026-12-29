import { defineConfig } from 'electron-vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { resolve } from 'path';
import rendererConfig from './vite.config'; // Import your existing React config

// Collect only bundled modules. Local file paths stay in the ignored build directory.
function inventory(target: string): Plugin {
  return {
    name: 'diagnostics-runtime-inventory',
    apply: 'build',
    writeBundle(_, bundle) {
      const ids = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const id of Object.keys(output.modules)) {
          const path = id.replaceAll('\\', '/');
          if (path.includes('node_modules/')) ids.add(path);
        }
      }
      const directory = resolve(__dirname, '../build/reports');
      mkdirSync(directory, { recursive: true });
      writeFileSync(resolve(directory, target + '.json'), JSON.stringify([...ids].sort()));
    },
  };
}

export default defineConfig((env) => ({
  main: {
    plugins: [inventory('main')],
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'electron/main/index.ts'),
        external: ['pino', 'pino-pretty', 'pino-roll', 'commander', 'open'],
      },
    },
  },
  preload: {
    plugins: [inventory('preload')],
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'electron/preload/index.ts'),
        output: {
          format: 'cjs', // Force CJS for the preload
          entryFileNames: 'index.js', // Change back to .js
        },
      },
    },
  },
  renderer: {
    ...withInventory(rendererConfig(env)),
    root: '.',
    build: {
      target: 'esnext',
      minify: false,
      commonjsOptions: {
        // Force Rollup to treat the protocol directory as CommonJS
        // even though it's not in node_modules
        include: [/solarxr-protocol/, /node_modules/],
        // Required for Flatbuffers/Generated code interop
        transformMixedEsModules: true,
      },
      rollupOptions: {
        input: resolve(__dirname, 'index.html'),
      },
    },
  },
}));

function withInventory(config: ReturnType<typeof rendererConfig>) {
  return { ...config, plugins: [config.plugins, inventory('renderer')] };
}
