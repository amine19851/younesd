import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SECURITY_TOOLS = [
  { name: 'gitleaks', command: 'gitleaks', args: ['detect', '--no-banner'] },
  { name: 'semgrep', command: 'semgrep', args: ['--config', 'auto', '--error'] },
];

export function evaluateToolResult(
  name,
  result,
  { allowMissing = false, ci = process.env.CI === 'true' } = {}
) {
  if (result?.error?.code === 'ENOENT') {
    if (allowMissing && !ci) {
      return {
        ok: true,
        skipped: true,
        exitCode: 0,
        reason: `${name} binary not found; skipped via --allow-missing outside CI`,
      };
    }
    return {
      ok: false,
      skipped: false,
      exitCode: 127,
      reason: `${name} binary not found; failing instead of masking missing scanner`,
    };
  }
  if (result?.error) {
    return {
      ok: false,
      skipped: false,
      exitCode: 1,
      reason: `${name} failed to execute: ${result.error.message}`,
    };
  }
  if (result?.signal) {
    return {
      ok: false,
      skipped: false,
      exitCode: 1,
      reason: `${name} terminated by signal ${result.signal}`,
    };
  }
  if (result?.status !== 0) {
    return {
      ok: false,
      skipped: false,
      exitCode: typeof result?.status === 'number' && result.status > 0 ? result.status : 1,
      reason: `${name} exited with code ${result?.status ?? 1}`,
    };
  }
  return { ok: true, skipped: false, exitCode: 0, reason: `${name} passed` };
}

export function runSecurityChecks({
  runner = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', shell: false }),
  allowMissing = false,
  ci = process.env.CI === 'true',
  logger = console,
} = {}) {
  const outcomes = [];
  for (const tool of SECURITY_TOOLS) {
    const res = runner(tool.command, tool.args);
    const evaluation = evaluateToolResult(tool.name, res, { allowMissing, ci });
    outcomes.push({ name: tool.name, ...evaluation });
    if (!evaluation.ok) {
      logger.error(`[check:security] ${evaluation.reason}`);
      return { ok: false, exitCode: evaluation.exitCode, outcomes };
    }
    if (evaluation.skipped) {
      logger.warn(`[check:security] ${evaluation.reason}`);
    }
  }
  return { ok: true, exitCode: 0, outcomes };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const allowMissing = process.argv.includes('--allow-missing');
  const summary = runSecurityChecks({ allowMissing });
  process.exit(summary.exitCode);
}
