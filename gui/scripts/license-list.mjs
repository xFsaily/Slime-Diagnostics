#!/usr/bin/env node
// Keep the original entry point, with the same checks used by Windows builds.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../tools/software_notices.py', import.meta.url));
const result = spawnSync('python', ['-I', '-B', script], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
