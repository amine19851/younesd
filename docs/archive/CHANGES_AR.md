# سجل التنظيف والإصلاحات — YounesPOS

> أُجري هذا التنظيف على نسخة المشروع الكاملة. الإصلاحات أدناه آمنة وذات أثر محدود (contained)،
> وتم التحقق منها بالفحص الثابت (static) لأن بيئة التنفيذ كانت بلا إنترنت (تعذّر `npm install` / `npm run build`).
> **مطلوب منك:** شغّل `npm install` مرة واحدة في الجذر وفي مجلد `server/`، ثم `npm run build`.

---

## 🔒 إصلاحات أمنية حرجة (P0)

1. **منع تسريب مفتاح Gemini إلى العميل**
   - حُذف الاعتماد على `import.meta.env.VITE_GEMINI_API_KEY` في الواجهة.
   - `GeminiProvider` صار يمرّ عبر مسار خادم جديد `POST /api/ai/generate` يستخدم مفتاح الخادم فقط.
   - الملفات: `src/ai/providers/GeminiProvider.ts`، `src/ai/components/ChatWidget.tsx`، `server/index.js`.

2. **تقييد CORS (قابل للضبط)**
   - `cors()` و Socket.io صارا يقرآن `ALLOWED_ORIGINS` من `.env` (مفصولة بفواصل).
   - فارغ = يسمح بالكل (سلوك متوافق مع الحالي حتى لا ينكسر وصول الهاتف على الشبكة المحلية).
   - الملف: `server/index.js`.

3. **مصادقة اختيارية على الـ API**
   - عيّن `API_TOKEN` في `.env` لتفعيل التحقق (Bearer أو `x-api-token`) على كل `/api`.
   - مساران عامان: `/api/heartbeat`، `/api/ip`. غير مفعّل افتراضيًا (متوافق مع الحالي).
   - الملف: `server/index.js`.

4. **تفعيل حماية الويب في Electron**
   - `webSecurity: false` → `true` (الأصول المحلية تُحمّل من `dist`).
   - الملف: `electron-main.cjs`.

5. **إزالة مسار النص الصريح في كلمات المرور**
   - `verifyPassword` لم يعد يرجع `plain === hash`؛ الآن يرفض أي hash غير bcrypt.
   - الملف: `src/core/auth/password.ts`.

6. **إزالة IP مثبّت في Capacitor**
   - حُذف `server.url: 'http://192.168.1.8:5173'` لمنع الكسر على شبكات أخرى؛ العنوان يُضبط ديناميكيًا.
   - الملف: `capacitor.config.ts`.

---

## 🧹 تنظيف الهيكل

- نُقلت سكربتات الصيانة والتجارب من الجذر و`server/` إلى مجلد `scripts/`.
- نُقلت الملفات الثقيلة/غير اللازمة (cloudflared.exe، ملفات .xlsx، AI_STUDIO_CONTEXT.md، ملفات سجلات JSON) إلى `scripts/_archive/` (لم تُحذف نهائيًا).
- جذر المشروع صار يحتوي فقط على ملفات الإعداد والمصدر الأساسية.

---

## 📌 ملاحظات للمراجعة لاحقًا (تتطلب بناء/تحقق)

- **مسارات `server/routes/*.js` غير مركّبة** (الخادم يستخدم مسارات مدمجة داخل `index.js`) — يُنصح بحذفها أو تركيبها لتفادي الازدواج.
- ازدواج عميل الـ API: `src/api/client.ts` (مستخدم بكثرة) مقابل `src/core/api/interceptors.ts` — يُفضّل التوحيد بعد توفّر البناء.
- ازدواج `src/components/Settings` مقابل `src/modules/Settings`، و`src/utils`↔`src/shared/utils`، و`src/db`↔`src/core/db`.
- إزالة `: any` (122 موضعًا) و`@ts-ignore` (6) وتقسيم الملفات الضخمة — تتطلب `tsc` للتحقق.

راجع صفحة التدقيق الكاملة في Notion للحصول على الخطة وبرومبتات Antigravity 2 الجاهزة.

## المرحلة P1 — التنظيم الاحترافي (نُفّذت)

### 1) توحيد عميل الـ API (مصدر واحد للحقيقة)

- دُمجت مزايا المعالجة المتقدّمة داخل `src/api/client.ts` على دالة `apiFetch`:
  - **مهلة (Timeout)** 8 ثوانٍ عبر `AbortController`.
  - **إعادة محاولة تلقائية (Retry)** عند رمز 429/503 (محاولتان).
  - **معالجة أخطاء موحّدة** عبر `AppError` + `ErrorCode` (NOT_FOUND / SERVER_UNAVAILABLE / AUTH_ERROR / VALIDATION_ERROR / NETWORK_ERROR) مع رسائل عربية واضحة للمستخدم.
  - استُخدم `catch (error: unknown)` بدل `any` (أكثر أمانًا للأنواع).
- حُذف الملف المكرّر الميت `src/core/api/interceptors.ts` (لم يكن يستورده أي ملف)، وأُزيل المجلد الفارغ `src/core/api`.
- لم تتغيّر الـ14 ملفًا المستوردة من `api/client` — لا حاجة لأي تعديل عليها.

### 2) استبدال console بالـ logger الموحّد

- استُبدلت كل عبارات `console.log/info/debug/warn/error` بـ `logger.debug/warn/error` في 24 ملفًا، مع إضافة استيراد `logger` تلقائيًا حيث لزم.
- `logger.debug` يطبع في وضع التطوير فقط (أنظف في الإنتاج)، بينما `warn`/`error` يبقيان دائمًا.
- استثناءات مقصودة بقيت كما هي: اعتراض `console.warn` في `App.tsx`، ومرجع `.catch(console.error)` في شاشة البيع.

### 3) تصنيف جداول Dexie (أنواع حقيقية بدل any)

- في `src/db/database.ts` صُنّفت الجداول الأساسية الخمسة:
  `products: Product` ، `customers: Customer` ، `transactions: Transaction` ، `ledger: LedgerEntry` ، `documents: ErpDocument` — متوافقة تمامًا مع `salesRepository`.

### ملاحظات التحقق

- البيئة هنا بلا إنترنت، لذا التعديلات فُحِصت فحصًا ثابتًا (grep) ولم تُبنَ. **شغّل محليًا** `npm run typecheck` للتأكيد النهائي.
- بنود مؤجّلة (تحتاج المُصرِّف محليًا): إزالة بقية `: any`/`@ts-ignore`، وbackoff تصاعدي لإعادة اتصال المزامنة، وبنود P2 (دمج Settings، توحيد utils/db، modules→features، تقسيم الملفات العملاقة).
