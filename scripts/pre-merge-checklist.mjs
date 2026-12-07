import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const localOnly = args.includes('--local-only');
const ownerApprovedFlag =
  args.includes('--owner-approved') || process.env.OWNER_APPROVED_MERGE === '1';
const baseIdx = args.indexOf('--base');
const baseRef =
  baseIdx !== -1 && args[baseIdx + 1] ? args[baseIdx + 1] : localOnly ? 'main' : 'origin/main';

function run(command, ignoreError = false) {
  try {
    return execSync(command, { encoding: 'utf-8', stdio: 'pipe' }).trim();
  } catch (err) {
    if (ignoreError) return err.stdout?.toString().trim() || '';
    console.error(`❌ فشل في تنفيذ الأمر: ${command}`);
    console.error(err.stderr?.toString());
    process.exit(1);
  }
}

export function findSecretMatchesInDiff(diffText) {
  const secretAssignmentPatterns = [
    /(?:^|[\s,{])(?:jwt_secret|api_key|secret_key|private_key|password|secret)\s*[:=]\s*(['"])([^'"\r\n]{6,})\1/i,
    /(?:^|[\s,{])(?:auth|access|refresh|session|admin)_?token\s*[:=]\s*(['"])([^'"\r\n]{6,})\1/i,
  ];
  const placeholderRegex = /^(?:dummy|test|mock|example|sample|changeme|placeholder|1234)/i;
  const findings = [];

  for (const line of String(diffText || '').split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    if (line.includes('${')) continue;
    for (const pattern of secretAssignmentPatterns) {
      const m = line.match(pattern);
      if (m && m[2] && !placeholderRegex.test(m[2])) {
        findings.push(line.slice(0, 160));
        break;
      }
    }
  }
  return findings;
}

const SENSITIVE_MERGE_PATTERNS = [
  /^\.github\/workflows\//,
  /^\.husky\//,
  /^AGENTS\.md$/,
  /^quality-baseline\.json$/,
  /^scripts\/guard-/,
  /^server\/migrations\//,
  /^server\/middleware\/(?:auth|lockDateGuard)\b/,
  /^server\/(?:money|settlementRounding|discountAllocation|checkoutGuards)\.js$/,
  /^server\/routes\/(?:posRoutes|posReturnsRoutes|treasuryRoutes|mobileSyncRoutes)\.js$/,
  /^server\/services\/(?:posService|profitService|integrityCheck|invoiceCancellationService)\.js$/,
  /^server\/repositories\/shifts\.repository\.js$/,
];

const GOVERNANCE_PROTECTED_PATTERNS = [
  /^\.github\/workflows\//,
  /^\.husky\//,
  /^AGENTS\.md$/,
  /^quality-baseline\.json$/,
  /^scripts\/guard-/,
];

export function findSensitiveFilesForMerge(changedFiles) {
  const normalized = (Array.isArray(changedFiles) ? changedFiles : [])
    .map(f =>
      String(f || '')
        .trim()
        .replace(/\\/g, '/')
    )
    .filter(Boolean);
  const sensitive = [];
  const governance = [];
  for (const file of normalized) {
    if (SENSITIVE_MERGE_PATTERNS.some(re => re.test(file))) {
      sensitive.push(file);
    }
    if (GOVERNANCE_PROTECTED_PATTERNS.some(re => re.test(file))) {
      governance.push(file);
    }
  }
  return { sensitive, governance };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  console.log('🔒 بدء قائمة تحقق ما قبل الدمج (Pre-Merge Checklist)...');

  console.log(`\n🔑 1. التحقق من عدم وجود أسرار مكشوفة مقارنة بـ ${baseRef}...`);
  const diffStr = run(
    `git diff ${baseRef}..HEAD -- . ":!scripts/pre-merge-checklist.mjs" ":!**/__tests__/**"`,
    true
  );
  const hits = findSecretMatchesInDiff(diffStr);
  if (hits.length > 0) {
    console.error('💥 تم رصد تعيينات أسرار محتملة في الفارق:');
    for (const h of hits) console.error('  ', h);
    process.exit(1);
  }
  console.log('✅ لا توجد أسرار حرفية مكشوفة في أسطر الإضافة.');

  const changedListRaw =
    run(`git diff --name-only ${baseRef}...HEAD`, true) ||
    run(`git diff --name-only ${baseRef}..HEAD`, true);
  const changedFiles = changedListRaw ? changedListRaw.split(/\r?\n/).filter(Boolean) : [];
  const { sensitive, governance } = findSensitiveFilesForMerge(changedFiles);

  if (localOnly) {
    const status = run('git status --short');
    if (status) {
      console.error('❌ شجرة العمل تحتوي تعديلات غير مثبتة قبل الدمج:\n' + status);
      process.exit(1);
    }
    if (sensitive.length > 0) {
      console.log('⚠️ ملفات حساسة ضمن الفارق تتطلب موافقة المالك الصريحة قبل الدمج:');
      for (const s of sensitive) console.log(`   - ${s}`);
    }
    console.log(`✅ الشجرة المحلية نظيفة وجاهزة للمراجعة/الدمج فوق ${baseRef}.`);
    process.exit(0);
  }

  console.log('\n🌐 2. التحقق من حالة فحوصات GitHub الفعلية...');
  const prDataJson = run('gh pr view --json statusCheckRollup,labels');
  const prData = JSON.parse(prDataJson);
  const rollup = prData.statusCheckRollup || [];
  const prLabels = Array.isArray(prData.labels) ? prData.labels.map(l => l.name) : [];

  if (sensitive.length > 0 && !ownerApprovedFlag) {
    console.error(
      '🛑 يمس هذا الـ PR ملفات مالية/ترحيل/مصادقة/حوكمة محظور دمجها تلقائياً وفق AGENTS.md:'
    );
    for (const s of sensitive) console.error(`   - ${s}`);
    console.error(
      'أعد التشغيل مع تمرير --owner-approved (أو OWNER_APPROVED_MERGE=1) فقط بعد موافقة المالك الصريحة.'
    );
    process.exit(1);
  }

  if (governance.length > 0 && !prLabels.includes('owner-approved')) {
    console.error('🛑 ملفات الحوكمة/البوابات تتطلب وسم owner-approved على طلب السحب قبل الدمج:');
    for (const g of governance) console.error(`   - ${g}`);
    process.exit(1);
  }

  if (rollup.length === 0) {
    console.error('💥 لا توجد فحوصات مُسجلة في هذا الـ PR! ربما لم تنتهِ بعد.');
    process.exit(1);
  }

  let allGreen = true;
  for (const check of rollup) {
    if (
      check.conclusion !== 'SUCCESS' &&
      check.status !== 'COMPLETED' &&
      check.state !== 'SUCCESS'
    ) {
      console.error(
        `❌ الفحص [${check.name || check.context}] لم ينجح. الحالة: ${check.status || check.state} | ${check.conclusion || ''}`
      );
      allGreen = false;
    } else {
      console.log(`✅ الفحص [${check.name || check.context}] ناجح.`);
    }
  }

  if (!allGreen) {
    console.error('💥 فشل أو لم يكتمل فحص واحد على الأقل في GitHub. يمنع الدمج حالياً.');
    process.exit(1);
  }
  console.log('✅ جميع فحوصات GitHub الفعلية خضراء وصحيحة.');

  console.log('\n🚀 3. تنفيذ الدمج الآمن...');
  try {
    const mergeResult = run('gh pr merge --merge --delete-branch');
    console.log('🎉 تم دمج الـ Pull Request بنجاح!');
    console.log(mergeResult);
  } catch {
    console.error('💥 فشل الدمج الفعلي. يرجى التحقق من الرسالة أعلاه.');
    process.exit(1);
  }
}
