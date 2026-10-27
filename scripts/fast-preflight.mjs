import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function run(command, options = {}) {
  try {
    return execSync(command, { encoding: 'utf-8', cwd: rootDir, stdio: options.stdio || 'pipe' });
  } catch (err) {
    if (options.ignoreError) return err.stdout || '';
    throw err;
  }
}

console.log('🚀 بدء الفحص السريع (Fast Preflight)...');

// 1. Get modified files (staged and unstaged)
let changedFiles = [];
try {
  const stdout = run('git diff --name-only HEAD');
  changedFiles = stdout.split('\n').filter(Boolean);
} catch (e) {
  console.log('⚠️ لا يوجد مستودع Git أو لا توجد ملفات معدلة. سيتم تجاوز الفحص السريع.');
  process.exit(0);
}

if (changedFiles.length === 0) {
  console.log('✅ لا توجد ملفات معدلة. الفحص السريع مكتمل.');
  process.exit(0);
}

const jsTsFiles = changedFiles.filter(f => f.match(/\.(js|mjs|cjs|ts|tsx)$/));
const allTrackedFiles = changedFiles.filter(f => fs.existsSync(path.join(rootDir, f)));

if (allTrackedFiles.length === 0) {
  console.log('✅ لا توجد ملفات معدلة حالياً موجودة في النظام. مكتمل.');
  process.exit(0);
}

// 2. Sanity Checks (console.log, .skip, .only)
console.log('\n🔍 1. فحص النظافة (Sanity Checks)...');
const forbiddenTokens = ['console.log', 'test.only', 'test.skip', 'it.only', 'it.skip'];
let sanityFailed = false;

for (const file of jsTsFiles) {
  // Exclude the script itself from forbidden tokens check
  if (file === 'scripts/fast-preflight.mjs') continue;

  const filePath = path.join(rootDir, file);
  if (!fs.existsSync(filePath)) continue;

  const content = fs.readFileSync(filePath, 'utf-8');
  for (const token of forbiddenTokens) {
    if (content.includes(token)) {
      console.error(`❌ خطأ: تم اكتشاف '${token}' في الملف: ${file}`);
      sanityFailed = true;
    }
  }
}
if (sanityFailed) {
  console.error('💥 فشل فحص النظافة. يرجى إزالة الممنوعات أعلاه قبل المتابعة.');
  process.exit(1);
} else {
  console.log('✅ فحص النظافة ناجح.');
}

// 3. Prettier
console.log('\n💅 2. فحص التنسيق (Prettier)...');
try {
  run(`npx prettier --check ${allTrackedFiles.join(' ')}`, { stdio: 'inherit' });
  console.log('✅ فحص التنسيق ناجح.');
} catch (e) {
  console.error('💥 فشل التنسيق. استخدم `npx prettier --write <ملفات>` لإصلاحها.');
  process.exit(1);
}

// 4. ESLint
if (jsTsFiles.length > 0) {
  console.log('\n🧹 3. فحص جودة الكود (ESLint)...');
  try {
    const existingJsTsFiles = jsTsFiles.filter(
      f => fs.existsSync(path.join(rootDir, f)) && !f.startsWith('scripts/')
    );
    if (existingJsTsFiles.length > 0) {
      run(`npx eslint --max-warnings=0 ${existingJsTsFiles.join(' ')}`, { stdio: 'inherit' });
      console.log('✅ فحص ESLint ناجح.');
    }
  } catch (e) {
    console.error('💥 فشل ESLint. يرجى إصلاح الأخطاء أعلاه.');
    process.exit(1);
  }
}

// 5. Typecheck Ratchet
console.log('\n🛡️ 4. فحص TypeScript (Ratchet)...');
try {
  run('npm run typecheck:ratchet', { stdio: 'inherit' });
  console.log('✅ فحص TypeScript ناجح.');
} catch (e) {
  console.error('💥 فشل Typecheck Ratchet. لا يسمح بالتراجعات في الأخطاء.');
  process.exit(1);
}

// 6. Vitest Related Tests
if (jsTsFiles.length > 0) {
  console.log('\n🧪 5. فحص الاختبارات المرتبطة (Vitest Related)...');
  try {
    const existingJsTsFiles = jsTsFiles.filter(
      f => fs.existsSync(path.join(rootDir, f)) && !f.startsWith('scripts/')
    );
    if (existingJsTsFiles.length > 0) {
      run(`npx vitest related --run --passWithNoTests ${existingJsTsFiles.join(' ')}`, {
        stdio: 'inherit',
      });
      console.log('✅ فحص الاختبارات المرتبطة ناجح.');
    }
  } catch (e) {
    console.error('💥 فشلت بعض الاختبارات المرتبطة. يرجى إصلاحها قبل تشغيل الفحص الكامل.');
    process.exit(1);
  }
}

console.log('\n🎉 اكتمل الفحص السريع (Fast Preflight) بنجاح!');
console.log(
  '💡 تذكير: هذا الفحص لا يغني أبداً عن تشغيل `npm run verify:ci` الكامل قبل فتح أي PR فعلي.'
);
