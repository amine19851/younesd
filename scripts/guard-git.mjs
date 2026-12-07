// PRO-GUARD-01 — ضابط تعويضي داخل المستودع.
// السبب المقاس (2026-08-20): المستودع private على خطة لا تتيح حماية الفروع ولا الـRulesets،
// فـ main يعود دائمًا protected=false. لذلك يُنقل الفرض إلى المستودع نفسه.
//
// ما يمنعه هذا الحارس فعلًا:
//   1. الالتزام مباشرة على فرع محمي.
//   2. الدفع المباشر إلى فرع محمي.
//   3. حذف فرع محمي من الريموت.
//   4. الدفع غير التقدمي (force) على أي فرع.
//
// حدوده المعلنة، لا تُنسَ: يُتجاوز بـ --no-verify أو من نسخة لم يُثبّت فيها husky.
// الطبقة المكمّلة التي لا تُتجاوز محليًا: .github/workflows/main-guard.yml

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PROTECTED_BRANCHES = ['main'];
const ZERO_SHA = '0'.repeat(40);
const mode = process.argv[2];

function fail(lines) {
  console.error('');
  console.error('[pro-guard] BLOCKED');
  for (const line of lines) {
    console.error('  ' + line);
  }
  console.error('');
  process.exit(1);
}

function currentBranch() {
  try {
    const out = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' });
    return out.trim();
  } catch {
    return '';
  }
}

function isAncestor(oldSha, newSha) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', oldSha, newSha], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function guardCommit() {
  const branch = currentBranch();
  if (!branch || branch === 'HEAD') {
    fail([
      'الالتزام في وضع detached HEAD ممنوع.',
      'أنشئ أو انتقل إلى فرع عمل قبل الالتزام:',
      '  git switch -c fix/my-change',
    ]);
  }
  if (!PROTECTED_BRANCHES.includes(branch)) return;
  fail([
    `الالتزام مباشرة على الفرع المحمي "${branch}" ممنوع.`,
    'اعمل على فرع ثم افتح Pull Request:',
    '  git switch -c chore/my-change',
  ]);
}

function guardPush() {
  let stdin = '';
  try {
    stdin = readFileSync(0, 'utf8');
  } catch {
    stdin = '';
  }
  const lines = stdin.split('\n').filter(line => line.trim() !== '');
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    const localSha = parts[1];
    const remoteRef = parts[2];
    const remoteSha = parts[3];
    const branch = String(remoteRef || '').replace('refs/heads/', '');
    const isProtected = PROTECTED_BRANCHES.includes(branch);
    if (isProtected && localSha === ZERO_SHA) {
      fail([`حذف الفرع المحمي "${branch}" من الريموت ممنوع.`]);
    }
    if (isProtected) {
      fail([
        `الدفع المباشر إلى الفرع المحمي "${branch}" ممنوع.`,
        'كل تغيير يمر عبر Pull Request وفحصين ناجحين.',
      ]);
    }
    if (remoteSha !== ZERO_SHA && localSha !== ZERO_SHA && !isAncestor(remoteSha, localSha)) {
      fail([
        `دفع غير تقدمي (force) إلى "${branch}" ممنوع.`,
        `البعيد ${remoteSha.slice(0, 7)} ليس سلفًا للمحلي ${localSha.slice(0, 7)}.`,
        'توقف وأبلغ المالك، أو افتح فرعًا جديدًا. ممنوع rebase وممنوع force.',
      ]);
    }
  }
}

if (mode === 'commit') {
  guardCommit();
} else if (mode === 'push') {
  guardPush();
} else {
  console.error('[pro-guard] usage: node scripts/guard-git.mjs <commit|push>');
  process.exit(1);
}
