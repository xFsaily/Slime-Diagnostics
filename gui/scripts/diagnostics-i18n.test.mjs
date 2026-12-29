import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { FluentBundle, FluentResource } from '@fluent/bundle';
import { diagnosticRoutes } from '../src/diagnostics/routes.ts';
import { poseLabels } from '../src/diagnostics/ui/rf-diagnosis.ts';

function messages(locale) {
  const file = new URL(`../public/i18n/${locale}/translation.ftl`, import.meta.url);
  const text = readFileSync(file, 'utf8');
  const bundle = new FluentBundle(locale);
  bundle.addResource(new FluentResource(text));
  const ids = new Set();
  for (const [, id] of text.matchAll(/^(diagnostics_[\w-]+)\s*=/gm)) {
    assert.ok(!ids.has(id) && bundle.hasMessage(id), `${locale}: ${id}`);
    ids.add(id);
  }
  return ids;
}

test('diagnostics labels resolve in both languages, including the six RF poses', () => {
  const ids = messages('en');
  assert.deepEqual(messages('zh-Hans'), ids);
  assert.ok(ids.has(diagnosticRoutes.devicesLabel));
  for (let step = 1; step <= 6; ++step) {
    const { orientation, gap } = poseLabels(step);
    assert.ok(ids.has(orientation) && ids.has(gap), `RF pose ${step}`);
  }

  // Only guard our old namespaces. Upstream may have its own beginner tutorials.
  const label = /['"`]((?:diagnostics_\w+|beginner_(?:usb|uf2|pair|rf|debug))-[\w-]*)/g;
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  for (const file of globSync('**/*.{ts,tsx}', { cwd: src })) {
    const text = readFileSync(join(src, file), 'utf8');
    for (const [, id] of text.matchAll(label)) {
      // Dynamic labels supply a prefix. A literal must match a complete message.
      const found = id.endsWith('-')
        ? [...ids].some((key) => key.startsWith(id))
        : ids.has(id);
      assert.ok(found, `${file}: ${id}`);
    }
  }
});
