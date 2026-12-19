#!/usr/bin/env node
/**
 * Runs Knip with KNIP_DISABLE_RAW_TRANSFER=1 so oxc-parser does not attempt
 * to allocate a 6 GiB aligned ArrayBuffer on memory-constrained Windows machines.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const isWin = process.platform === 'win32';
const knipBin = path.join(rootDir, 'node_modules', '.bin', isWin ? 'knip.cmd' : 'knip');
const extraArgs = process.argv.slice(2);

const res = spawnSync(knipBin, extraArgs, {
  cwd: rootDir,
  stdio: 'inherit',
  shell: isWin,
  env: {
    ...process.env,
    KNIP_DISABLE_RAW_TRANSFER: '1',
  },
});

process.exit(res.status ?? 1);
