import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const gate = require('../scripts/audit-gate');

const SCRIPTS_DIR = path.join(__dirname, '..', 'scripts');
const GATE_SCRIPT = path.join(SCRIPTS_DIR, 'audit-gate.js');

function reportWith(counts) {
  return JSON.stringify({
    auditReportVersion: 2,
    vulnerabilities: {},
    metadata: { vulnerabilities: counts },
  });
}

function reportWithPackages(entries, counts) {
  const vulnerabilities = {};
  for (const [name, severity] of Object.entries(entries)) {
    vulnerabilities[name] = { name, severity, via: [], effects: [], range: '*', nodes: [] };
  }
  return JSON.stringify({
    auditReportVersion: 2,
    vulnerabilities,
    metadata: { vulnerabilities: counts },
  });
}

function runGateWithReport(payload) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-gate-'));
  const file = path.join(dir, 'report.json');
  fs.writeFileSync(file, payload);
  const result = spawnSync(process.execPath, [GATE_SCRIPT, '--report-file', file], {
    encoding: 'utf8',
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('audit gate (P0-1) — verdict logic', () => {
  it('fails the gate when a high advisory is present', () => {
    const verdict = gate.decide({
      status: 1,
      stdout: reportWithPackages(
        { tar: 'high', glob: 'moderate' },
        { info: 0, low: 0, moderate: 1, high: 1, critical: 0 }
      ),
    });

    expect(verdict.outcome).toBe('block');
    expect(verdict.summary.blocking).toBe(1);
    expect(verdict.blockingPackages).toEqual(['tar']);
  });

  it('fails the gate when a critical advisory is present', () => {
    const verdict = gate.decide({
      status: 1,
      stdout: reportWithPackages(
        { lodash: 'critical' },
        { info: 0, low: 0, moderate: 0, high: 0, critical: 1 }
      ),
    });

    expect(verdict.outcome).toBe('block');
    expect(verdict.blockingPackages).toEqual(['lodash']);
  });

  it('passes with moderate advisories and still reports them', () => {
    const verdict = gate.decide({
      status: 1,
      stdout: reportWithPackages(
        { rimraf: 'moderate', temp: 'moderate' },
        { info: 0, low: 0, moderate: 2, high: 0, critical: 0 }
      ),
    });

    expect(verdict.outcome).toBe('pass');
    expect(verdict.summary.counts.moderate).toBe(2);
    expect(verdict.visiblePackages).toEqual(['rimraf', 'temp']);
  });

  it('passes on a clean report', () => {
    const verdict = gate.decide({
      status: 0,
      stdout: reportWith({ info: 0, low: 0, moderate: 0, high: 0, critical: 0 }),
    });

    expect(verdict.outcome).toBe('pass');
    expect(verdict.summary.total).toBe(0);
  });

  it('classifies a registry outage as unreachable instead of a pass', () => {
    const verdict = gate.decide({
      status: 1,
      stdout: '',
      stderr:
        'npm ERR! code ENOTFOUND\nnpm ERR! network request to https://registry.npmjs.org failed',
    });

    expect(verdict.outcome).toBe('unreachable');
  });

  it('classifies non-JSON, non-network output as unverifiable', () => {
    const verdict = gate.decide({
      status: 1,
      stdout: 'npm ERR! code ELIFECYCLE',
      stderr: 'npm ERR! Missing script: "audit"',
    });

    expect(verdict.outcome).toBe('unverifiable');
  });
});

describe('audit gate (P0-1) — CLI exit codes', () => {
  it('exits 1 on a high advisory report', () => {
    const run = runGateWithReport(
      reportWithPackages({ tar: 'high' }, { info: 0, low: 0, moderate: 0, high: 1, critical: 0 })
    );

    expect(run.status).toBe(1);
    expect(run.stderr).toContain('FAIL');
    expect(run.stderr).toContain('tar');
  });

  it('exits 0 on a moderate-only report and prints the report-only line', () => {
    const run = runGateWithReport(
      reportWithPackages(
        { rimraf: 'moderate' },
        { info: 0, low: 0, moderate: 1, high: 0, critical: 0 }
      )
    );

    expect(run.status).toBe(0);
    expect(run.stdout).toContain('REPORT-ONLY');
    expect(run.stdout).toContain('moderate=1');
  });
});
