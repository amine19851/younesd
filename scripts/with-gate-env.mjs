// This file exists to prevent R2 failures (local gate failing due to a missing environment variable).
// It injects an ephemeral JWT_SECRET into the child process environment if a valid one isn't
// already set, ensuring the local gate is frictionless and identical to CI.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function sweepStaleTestTempDirs(maxAgeMs = 15 * 60 * 1000) {
  const tmpRoot = os.tmpdir();
  const now = Date.now();
  try {
    for (const entry of fs.readdirSync(tmpRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('superpos-test-')) continue;
      const fullPath = path.join(tmpRoot, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs >= maxAgeMs) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {
        // ignore locked directories from concurrent processes
      }
    }
  } catch {
    // non-fatal cleanup failure
  }
}

let env = { ...process.env };

const loopbackBypass = ['localhost', '127.0.0.1', '::1'];
const existingNoProxy = String(env.NO_PROXY || env.no_proxy || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const mergedNoProxy = Array.from(new Set([...existingNoProxy, ...loopbackBypass])).join(',');
env.NO_PROXY = mergedNoProxy;
env.no_proxy = mergedNoProxy;

if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32) {
  console.log('[gate-env] JWT_SECRET: inherited from environment');
} else {
  console.log('[gate-env] JWT_SECRET: injected (ephemeral, 64 hex chars)');
  env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
}

if (
  env.NODE_ENV === 'production' &&
  (!env.AUDIT_CHAIN_KEY || env.AUDIT_CHAIN_KEY.trim().length < 32)
) {
  console.log('[gate-env] AUDIT_CHAIN_KEY: injected for production gate (ephemeral, 64 hex chars)');
  env.AUDIT_CHAIN_KEY = crypto.randomBytes(32).toString('hex');
}

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Error: no command provided');
  process.exit(1);
}

const isWin = process.platform === 'win32';
// When using shell: true on Windows, Node concatenates arguments with spaces, which strips quotes.
// We must manually quote arguments containing spaces.
const spawnArgs = args
  .slice(1)
  .map(arg => (isWin && arg.includes(' ') ? `"${arg.replace(/"/g, '\\"')}"` : arg));

const child = spawn(args[0], spawnArgs, {
  env,
  stdio: 'inherit',
  shell: isWin,
});

child.on('error', err => {
  if (err.code === 'ENOENT') process.exit(127);
  console.error('Child process error:', err);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  sweepStaleTestTempDirs(15 * 60 * 1000);
  if (code !== null) {
    process.exit(code);
  } else if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(0);
  }
});

process.on('SIGINT', () => {
  if (!child.killed) child.kill('SIGINT');
});

process.on('SIGTERM', () => {
  if (!child.killed) child.kill('SIGTERM');
});
