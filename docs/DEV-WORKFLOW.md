# SuperPOS Development Workflow Guide (DEV-WORKFLOW)

هذا الدليل يوضح مسار التطوير الموصى به للمطورين والوكلاء (Agents) لتسريع دورة التطوير والتحقق المحلي مع الحفاظ على أعلى معايير الجودة وسلامة النظام.

---

## 1. مستويات المهام ومسار التحقق الموصى به (Task Level Matrix)

| مستوى المهمة                  | نوع التغيير                                        | أمر التحقق المحلي الموصى به                   | مسار الدفع والتحقق                                                                  |
| :---------------------------- | :------------------------------------------------- | :-------------------------------------------- | :---------------------------------------------------------------------------------- |
| **T0 (Docs)**                 | وثائق، ملفات Markdown، تعليقات فقط                 | `npx prettier --check <الملفات المعدلة>`      | دفع مباشر للفرع (`git push`)؛ خطاف الدفع يتحقق سريعاً في ثوانٍ.                     |
| **T1 (Fast / UI / Tooling)**  | إصلاحات أخطاء، تعديلات واجهة خفيفة، أدوات تطوير    | `QUALITY_RATCHET_MODE=tsc npm run check:fast` | دفع واحد فقط (`ONE push`)؛ يشغل خطاف الدفع السريع الفحوصات المرتبطة فقط.            |
| **T2 / T3 (Core / Features)** | ميزات جديدة، تعديلات في المنطق المحاسبي، المعمارية | `npm run verify:ci` (مرة واحدة محلياً)        | تشغيل البوابة الكاملة محلياً قبل فتح الـ Pull Request لضمان النجاح من المرة الأولى. |

---

## 2. بنية خطاف الدفع السريع (Fast Pre-Push Hook)

يقع الخطاف المحلي في `.husky/pre-push` ويستدعي `scripts/prepush-fast.mjs`. يقوم بما يلي:

1. **حارس المستودع أولاً (`guard-git push`):**
   - يعمل كأول خطوة لمنع أي دفع مباشر إلى الفروع المحمية (`main`) أو أي دفع إجباري (`--force`).
2. **فحص الـ TypeScript السريع (`QUALITY_RATCHET_MODE=tsc`):**
   - يفحص المشروع بالكامل ضد خط الأساس (`quality-baseline.json`) للتأكد من عدم وجود أي خطأ برمجي (`TSC_ERRORS = 0`).
3. **تشغيل الاختبارات المتأثرة فقط (`Vitest Affected Tests`):**
   - ينفذ: `vitest run --changed origin/main --passWithNoTests`.
   - يشغل فقط ملفات الاختبار المرتبطة بالملفات المعدلة، مما يقلص زمن الفحص من ~10 دقائق إلى أقل من دقيقة.
4. **فحص الخادم عند اللزوم (`Server Check`):**
   - إذا تم تعديل أي ملف تحت `server/`، يتم تشغيل الفحص الرسمي للخادم: `npm --prefix server run check`.
5. **التصعيد التلقائي للفحص الكامل (`Full Suite Fallback`):**
   - إذا شمل التعديل ملفات التبعيات أو الإعدادات (`package.json`, `package-lock.json`, أو ملفات `vitest.config.*` / `vite.config.*`)، يُشغل الخطاف تلقائياً حزمة الاختبارات الكاملة (1404+ اختبار).
6. **مفتاح التجاوز الكامل (`PREPUSH_FULL=1`):**
   - إذا رغب المطور في تشغيل الفحص الكامل القديم يدوياً قبل الدفع:
     ```bash
     PREPUSH_FULL=1 git push
     ```

---

## 3. فخ التغطية القديمة (The Stale-Coverage Trap)

### المشكلة:

عند تشغيل اختبارات التغطية (`npm run test:cov` أو بوابة CI الكاملة محلياً)، يتم إنشاء مجلد `coverage/` وبداخله `coverage/coverage-summary.json`.
يقوم سكربت `scripts/typecheck-ratchet.mjs` بالتحقق من وضع التشغيل عبر:

```javascript
const summaryExists = existsSync('coverage/coverage-summary.json');
const mode = process.env.QUALITY_RATCHET_MODE || (summaryExists ? 'full' : 'tsc');
```

إذا كان الملف موجوداً من عملية تشغيل سابقة ولم يتم تحديد `QUALITY_RATCHET_MODE`، يتحول السكربت تلقائياً إلى الوضع الكامل (`full`). فإذا لم تكن قد أعدت تشغيل جميع الاختبارات بالتغطية الكاملة، يفشل الفحص بخطأ وهمي:
`RATCHET_REGRESSION` أو `RATCHET_UNMEASURABLE: coverage/vitest-report.json missing`.

### الحل الصحيح:

1. **تحديد الوضع صراحة:**
   استخدم دائماً متغير البيئة:
   ```bash
   QUALITY_RATCHET_MODE=tsc npm run typecheck:ratchet
   ```
2. **أو تنظيف مجلد التغطية القديم:**
   ```bash
   rm -rf coverage/
   ```
   (سكربت `prepush-fast.mjs` يقوم بضبط `QUALITY_RATCHET_MODE=tsc` تلقائياً لتفادي هذا الفخ تماماً).

---

## 4. البوابة الرسمية (The Official Gate)

- يظل سير العمل على **GitHub Actions CI** هو البوابة الرسمية المعتمدة والوحيدة المكتملة (`npm run verify:ci:full`).
- أي تعديل لا يُقبل ولا يُدمج في المستودع إلا بعد اجتياز فحوصات الـ CI الرسمية بنجاح 100%.
