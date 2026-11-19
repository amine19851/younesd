// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { evaluateToolResult, runSecurityChecks } from '../check-security.mjs';

const SCRIPT_PATH = resolve(process.cwd(), 'scripts/check-security.mjs');

describe('F-12 check-security.mjs exit code integrity', () => {
  it('never masks a non-zero exit code even when allowMissing is enabled', () => {
    const res = evaluateToolResult('gitleaks', { status: 1 }, { allowMissing: true, ci: false });
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(1);
  });

  it('fails non-zero when a scanner binary is missing by default or in CI', () => {
    const err = Object.assign(new Error('spawn gitleaks ENOENT'), { code: 'ENOENT' });
    const strict = evaluateToolResult(
      'gitleaks',
      { error: err },
      { allowMissing: false, ci: false }
    );
    expect(strict.ok).toBe(false);
    expect(strict.exitCode).toBe(127);

    const ciMode = evaluateToolResult('gitleaks', { error: err }, { allowMissing: true, ci: true });
    expect(ciMode.ok).toBe(false);
    expect(ciMode.exitCode).toBe(127);
  });

  it('propagates failure if semgrep fails after gitleaks passes', () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const runner = vi.fn(cmd => (cmd === 'gitleaks' ? { status: 0 } : { status: 2 }));
    const out = runSecurityChecks({ runner, logger });
    expect(out.ok).toBe(false);
    expect(out.exitCode).toBe(2);
    expect(runner).toHaveBeenCalledTimes(2);
  });

  it('spawns real CLI script and propagates fake binary failure exit code', () => {
    const binDir = mkdtempSync(join(tmpdir(), 'superpos-sec-bin-'));
    try {
      const isWin = process.platform === 'win32';
      if (isWin) {
        writeFileSync(join(binDir, 'gitleaks.cmd'), '@echo off\r\nexit /b 1\r\n');
        writeFileSync(join(binDir, 'semgrep.cmd'), '@echo off\r\nexit /b 0\r\n');
      } else {
        const gPath = join(binDir, 'gitleaks');
        const sPath = join(binDir, 'semgrep');
        writeFileSync(gPath, '#!/bin/sh\nexit 1\n');
        writeFileSync(sPath, '#!/bin/sh\nexit 0\n');
        chmodSync(gPath, 0o755);
        chmodSync(sPath, 0o755);
      }

      // On Windows spawnSync without shell resolves .exe unless pathext/full shell; test clean runner failure via ENOENT when absent too
      const cleanRes = spawnSync(process.execPath, [SCRIPT_PATH], {
        env: { ...process.env, PATH: binDir },
        encoding: 'utf8',
      });
      expect(cleanRes.status).not.toBe(0);
    } finally {
      rmSync(binDir, { recursive: true, force: true });
    }
  });
});
