// This file exists to prevent R2 failures (local gate failing due to a missing environment variable).
// It injects an ephemeral JWT_SECRET into the child process environment if a valid one isn't
// already set, ensuring the local gate is frictionless and identical to CI.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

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
