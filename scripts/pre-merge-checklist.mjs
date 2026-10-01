import { execSync } from 'child_process';
import readline from 'readline';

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

console.log('🔒 بدء قائمة تحقق ما قبل الدمج (Pre-Merge Checklist)...');

// 1. Check for exposed secrets
console.log('\n🔑 1. التحقق من عدم وجود أسرار مكشوفة (Secrets)...');
const diffStr = run(
  'git diff origin/main..HEAD -- . ":!scripts/pre-merge-checklist.mjs"',
  true
).toLowerCase();
const secretKeywords = ['jwt_secret=', 'api_key=', 'password=', 'token=', 'secret='];
let foundSecret = false;
for (const secret of secretKeywords) {
  if (diffStr.includes(secret)) {
    console.warn(`⚠️ تحذير: ربما تم الكشف عن أسرار مشابهة لـ '${secret}' في الـ Diff.`);
    foundSecret = true;
  }
}
if (foundSecret) {
  console.error('💥 الرجاء مراجعة التغييرات لإزالة الأسرار المكشوفة قبل الدمج.');
  process.exit(1);
}

// 2. Verify GitHub PR checks
console.log('\n🌐 2. التحقق من حالة فحوصات GitHub الفعلية...');
let prDataJson = run('gh pr view --json statusCheckRollup');
const prData = JSON.parse(prDataJson);
const rollup = prData.statusCheckRollup || [];

if (rollup.length === 0) {
  console.error('💥 لا توجد فحوصات مُسجلة في هذا الـ PR! ربما لم تنتهِ بعد.');
  process.exit(1);
}

let allGreen = true;
for (const check of rollup) {
  if (check.conclusion !== 'SUCCESS' && check.status !== 'COMPLETED' && check.state !== 'SUCCESS') {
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
} else {
  console.log('✅ جميع فحوصات GitHub الفعلية خضراء وصحيحة.');
}

console.log('\n🚀 3. تنفيذ الدمج الآمن...');
try {
  const mergeResult = run('gh pr merge --merge --delete-branch');
  console.log('🎉 تم دمج الـ Pull Request بنجاح!');
  console.log(mergeResult);
} catch (e) {
  console.error('💥 فشل الدمج الفعلي. يرجى التحقق من الرسالة أعلاه.');
  process.exit(1);
}
