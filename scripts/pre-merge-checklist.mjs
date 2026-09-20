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

// 1. Check for overrides in commit messages
console.log('\n🔎 1. التحقق من عدم وجود تجاوزات (Overrides)...');
const commitLogs = run('git log origin/main..HEAD', true);
const overrides = ['--admin', '--force', '--no-verify'];
let foundOverride = false;
for (const override of overrides) {
  if (commitLogs.includes(override)) {
    console.error(`❌ خطأ: تم العثور على أثر لاستخدام '${override}' في سجلات الالتزام (Commit Logs).`);
    foundOverride = true;
  }
}
if (foundOverride) {
  console.error('💥 فشل التحقق. التجاوزات ممنوعة باتاً حسب القواعد المعمارية.');
  process.exit(1);
} else {
  console.log('✅ لا توجد تجاوزات في سجل الالتزامات.');
}

// 2. Check for exposed secrets
console.log('\n🔑 2. التحقق من عدم وجود أسرار مكشوفة (Secrets)...');
// Simple search in diff for potential hardcoded secrets
const diffStr = run('git diff origin/main..HEAD -- . ":!scripts/pre-merge-checklist.mjs"', true).toLowerCase();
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
} else {
  console.log('✅ لم يتم رصد أي أسرار مكشوفة.');
}

// 3. Verify GitHub PR checks
console.log('\n🌐 3. التحقق من حالة فحوصات GitHub الفعلية...');
let prDataJson = '';
try {
  prDataJson = run('gh pr view --json statusCheckRollup');
} catch (e) {
  console.error('💥 تعذر جلب حالة الـ PR من GitHub. تأكد من وجود PR مفتوح ومن توفر أداة gh.');
  process.exit(1);
}

try {
  const prData = JSON.parse(prDataJson);
  const rollup = prData.statusCheckRollup || [];
  
  if (rollup.length === 0) {
    console.error('💥 لا توجد فحوصات مُسجلة في هذا الـ PR! ربما لم تنتهِ بعد أو لم يتم إعداد Actions.');
    process.exit(1);
  }

  let allGreen = true;
  for (const check of rollup) {
    if (check.conclusion !== 'SUCCESS' && check.status !== 'COMPLETED' && check.state !== 'SUCCESS') {
      console.error(`❌ الفحص [${check.name || check.context}] لم ينجح. الحالة: ${check.status || check.state} | ${check.conclusion || ''}`);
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
} catch (e) {
  console.error('💥 خطأ أثناء تحليل نتيجة GitHub:', e.message);
  process.exit(1);
}

console.log('\n🎉 جميع الفحوصات الأمنية والإجرائية ناجحة. النظام مُصرّح للدمج (gh pr merge)!');
