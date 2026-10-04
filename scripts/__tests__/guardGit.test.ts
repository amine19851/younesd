// @vitest-environment node
// GUARD-UNTESTED-01: contract tests for scripts/guard-git.mjs
// The guard exports nothing and exits on import, so the real contract is
// tested through a child process: exit code + stderr, inside a throwaway repo.
// A throwaway repo is mandatory: in CI the checkout is a detached HEAD, so
// asserting against the real working branch would be non-deterministic.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const GUARD = resolve(process.cwd(), 'scripts/guard-git.mjs');
const ZERO = '0'.repeat(40);

let repo = '';
let decoyDir = '';
let originalGitDir: string | undefined;

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith('GIT_')) {
      delete env[key];
    }
  }
  return env;
}

function git(args: string[]): string {
  const r = spawnSync('git', args, { cwd: repo, env: cleanEnv(), encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error('git ' + args.join(' ') + ' failed: ' + String(r.stderr));
  }
  return String(r.stdout).trim();
}

function runGuard(mode: string, stdin: string) {
  return spawnSync(process.execPath, [GUARD, mode], {
    cwd: repo,
    env: cleanEnv(),
    input: stdin,
    encoding: 'utf8',
  });
}

beforeAll(() => {
  decoyDir = mkdtempSync(join(tmpdir(), 'guard-git-decoy-'));
  originalGitDir = process.env.GIT_DIR;
  process.env.GIT_DIR = join(decoyDir, 'decoy.git');

  repo = mkdtempSync(join(tmpdir(), 'guard-git-'));
  git(['init', '--initial-branch=main']);

  const absoluteGitDir = realpathSync(git(['rev-parse', '--absolute-git-dir']));
  const realRepo = realpathSync(repo);
  if (!absoluteGitDir.toLowerCase().startsWith(realRepo.toLowerCase())) {
    throw new Error(
      `Isolation failed: absolute git dir ${absoluteGitDir} does not start with repo dir ${realRepo}`
    );
  }

  git(['config', 'user.email', 'guard-test@example.com']);
  git(['config', 'user.name', 'Guard Test']);
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  git(['add', 'a.txt']);
  git(['commit', '-m', 'one']);
});

afterAll(() => {
  if (originalGitDir === undefined) {
    delete process.env.GIT_DIR;
  } else {
    process.env.GIT_DIR = originalGitDir;
  }
  if (repo) rmSync(repo, { recursive: true, force: true });
  if (decoyDir) rmSync(decoyDir, { recursive: true, force: true });
});

describe('guard-git.mjs push mode', () => {
  it('blocks a direct push to a protected branch', () => {
    const sha = git(['rev-parse', 'HEAD']);
    const r = runGuard('push', 'refs/heads/main ' + sha + ' refs/heads/main ' + sha + '\n');
    expect(r.status).toBe(1);
    expect(String(r.stderr)).toContain('[pro-guard] BLOCKED');
  });

  it('blocks deleting a protected branch on the remote', () => {
    const sha = git(['rev-parse', 'HEAD']);
    const r = runGuard('push', '(delete) ' + ZERO + ' refs/heads/main ' + sha + '\n');
    expect(r.status).toBe(1);
    expect(String(r.stderr)).toContain('[pro-guard] BLOCKED');
  });

  it('allows a fast-forward push to a non-protected branch', () => {
    const oldSha = git(['rev-parse', 'HEAD']);
    writeFileSync(join(repo, 'a.txt'), 'two\n');
    git(['add', 'a.txt']);
    git(['commit', '-m', 'two']);
    const newSha = git(['rev-parse', 'HEAD']);
    const r = runGuard('push', 'refs/heads/work ' + newSha + ' refs/heads/work ' + oldSha + '\n');
    expect(r.status).toBe(0);
  });

  it('allows creating a new branch (remote sha is zero)', () => {
    const sha = git(['rev-parse', 'HEAD']);
    const r = runGuard('push', 'refs/heads/work ' + sha + ' refs/heads/work ' + ZERO + '\n');
    expect(r.status).toBe(0);
  });

  it('blocks a non-fast-forward push even on a non-protected branch', () => {
    const mainSha = git(['rev-parse', 'main']);
    git(['checkout', '--orphan', 'lonely']);
    writeFileSync(join(repo, 'b.txt'), 'orphan\n');
    git(['add', 'b.txt']);
    git(['commit', '-m', 'orphan']);
    const orphanSha = git(['rev-parse', 'HEAD']);
    git(['checkout', 'main']);
    const r = runGuard(
      'push',
      'refs/heads/work ' + orphanSha + ' refs/heads/work ' + mainSha + '\n'
    );
    expect(r.status).toBe(1);
    expect(String(r.stderr)).toContain('[pro-guard] BLOCKED');
  });

  it('allows an empty push payload', () => {
    const r = runGuard('push', '');
    expect(r.status).toBe(0);
  });

  // Documents GUARD-MALFORMED-CRASH-01: a malformed line still fails closed
  // (exit 1) but crashes before printing the BLOCKED message. Behavior is
  // recorded here, not fixed in this channel.
  it('fails closed on a malformed push line', () => {
    const r = runGuard('push', 'refs/heads/work\n');
    expect(r.status).toBe(1);
  });
});

describe('guard-git.mjs commit mode', () => {
  it('blocks a commit on a protected branch', () => {
    git(['checkout', 'main']);
    const r = runGuard('commit', '');
    expect(r.status).toBe(1);
    expect(String(r.stderr)).toContain('[pro-guard] BLOCKED');
  });

  it('allows a commit on a non-protected branch', () => {
    git(['switch', '-c', 'feature/allowed']);
    const r = runGuard('commit', '');
    expect(r.status).toBe(0);
    git(['checkout', 'main']);
  });

  // Documents GUARD-DETACHED-OPEN-01: on a detached HEAD the guard currently
  // ALLOWS the commit, because rev-parse --abbrev-ref HEAD returns "HEAD".
  // CI checkouts are always detached. Recorded, not fixed, in this channel.
  it('currently allows a commit on a detached HEAD', () => {
    git(['checkout', '--detach']);
    const r = runGuard('commit', '');
    expect(r.status).toBe(0);
    git(['checkout', 'main']);
  });
});

describe('guard-git.mjs argument handling', () => {
  it('exits 1 with usage when the mode is unknown', () => {
    const r = runGuard('bogus', '');
    expect(r.status).toBe(1);
    expect(String(r.stderr)).toContain('usage');
  });
});
