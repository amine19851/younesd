# التقرير الشامل لتدقيق الشيفرة وخطة الإصلاح الهندسية — SuperPOS

> [!IMPORTANT]
> تم إعداد هذا التقرير بعد فحص ومسح دقيق لقاعدة شيفرة **SuperPOS** بكامل طبقاتها: البنية التحتية الخلفية (Node.js/Express/SQLite)، محرك البيانات والعملات (`server/money.js` و `ledger.service.js`)، الواجهة الأمامية (React 19/TypeScript)، ومحرك المزامنة وقواعد البيانات المحلية (Dexie.js).
> تم تقسيم الفحص وخطة الإصلاح إلى **7 مراحل هندسية متتالية** لضمان أعلى مستويات الأمان والاستقرار المالي.

---

## 🗺️ خريطة المراحل السبع للتدقيق والإصلاح (Roadmap)

```mermaid
flowchart TD
    M1["المرحلة 1: الأمان العام والمصادقة (Auth & Security)"] --> M2["المرحلة 2: النواة المالية وقاعدة البيانات (DB & Financial Invariants)"]
    M2 --> M3["المرحلة 3: نقطة البيع والمرتجعات والعتاد (POS & Hardware)"]
    M3 --> M4["المرحلة 4: إدارة المخزون والصلاحيات (Inventory & Batches)"]
    M4 --> M5["المرحلة 5: العملاء والديون ودفتر الأستاذ (Customers & Ledger)"]
    M5 --> M6["المرحلة 6: الخزينة، المصاريف والنسخ الاحتياطي (Treasury & Settings)"]
    M6 --> M7["المرحلة 7: محرك المزامنة والأداء دون اتصال (Sync Engine & Offline)"]
```

---

## 🔍 المرحلة 1: الأمان العام، المصادقة وتوجيه المسارات (Auth & Core Routing)

### 1.1 الثغرات والأخطاء المكتشفة

1. **ثغرة تصفير المصنع غير الآمنة في الواجهة الأمامية**:
   - **الملف**: [`src/App.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/App.tsx#L318-L345)
   - **الخلل**: يقوم الكود بفحص مفتاح في المتصفح `localStorage.getItem('admin_reset_approved') === 'true'`. وفي حال وجوده، يقوم تلقائياً بمسح كامل جداول Dexie (`transactions`, `ledger`, `documents`, `supplier_invoices`, `suppliers`) دون طلب مصادقة من الخادم أو التحقق من جلسة المدير (Admin Session). أي مستخدم يستطيع فتح DevTools وكتابة هذا السطر لتصفير بيانات المحل محلياً.
   - **الخطورة**: **حرجة جداً (Critical)**.

2. **تسرب المصادقة وكسر استيراد البيانات CSV**:
   - **الملف**: [`src/modules/Settings/pages/ImportCenterSettings.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Settings/pages/ImportCenterSettings.tsx#L131)
   - **الخلل**: يتم استخراج الرمز المميز عبر `localStorage.getItem('token')` بينما التطبيق يخزن الرمز تحت مفتاح `younes_api_token`. يؤدي هذا إلى إرسال `Authorization: Bearer null` دائماً ورفض كل عمليات الاستيراد بـ `401 Unauthorized`.
   - **الخطورة**: **عالية (High)**.

3. **مسارات معزولة ومكررة في الخادم (Orphaned Dead Routes)**:
   - **الملف**: `server/routes/shiftRoutes.js`
   - **الخلل**: هذا الملف موجود وغير مربوط في [`server/index.js`](file:///c:/Users/amine/SuperPOS_shop/server/index.js)، حيث يتم الاعتماد على `server/routes/shift.routes.js`. وجود ملفات معزولة يسبب ارتباكاً هندسياً وإمكانية تنفيذ منطق غير محدث.
   - **الخطورة**: **متوسطة (Medium)**.

### 1.2 خطة الإصلاح (Remediation Plan)

- [ ] حذف منطق `admin_reset_approved` من `src/App.tsx` وربط عمليات التصفير أو مسح البيانات بطلب مصادقة رسمي موقّع برمز `PIN` من الخادم عبر نقطة نهاية محمية.
- [ ] توحيد استخراج الرمز المميز عبر دالة موحدة (`getAuthToken()`) بدلاً من القراءة المباشرة من `localStorage` في صفحات الإعدادات.
- [ ] إزالة الملف المعزول `server/routes/shiftRoutes.js` وتأكيد سلامة المسار الفعلي في `shift.routes.js`.

---

## 💰 المرحلة 2: النواة المالية وقاعدة البيانات (Database & Financial Invariants)

### 2.1 الثغرات والأخطاء المكتشفة

1. **انتهاك الثوابت المالية في اعتراض التدفق النقدي ومستندات البيع**:
   - **الملف**: [`server/services/posService.js`](file:///c:/Users/amine/SuperPOS_shop/server/services/posService.js#L147-L174) و [`server/services/posService.js`](file:///c:/Users/amine/SuperPOS_shop/server/services/posService.js#L478-L600)
   - **الخلل**: يتم إدراج قيود في جداول `cashflow` و `documents` و `ledger` باستخدام الأعمدة العشرية القديمة (`amount`, `debit`, `credit`, `currentDebt`, `creditBalance`) كقيم REAL، والاعتماد على Triggers لتحويلها، بدلاً من التمرير الإلزامي للأعمدة الصحيحة (`*Cents`). هذا يخالف القاعدة الصارمة `TREASURY-NO-CENTS-01` ويهدد بدقة المليمات في العمليات الكبيرة.
   - **الخطورة**: **حرجة مالياً (Critical / Financial Invariant)**.

2. **حساب أرباح وهمي وثابت بنسبة 20% في لوحة التحكم**:
   - **الملف**: [`server/services/statsService.js`](file:///c:/Users/amine/SuperPOS_shop/server/services/statsService.js#L33)
   - **الخلل**: يحتوي الكود على الحساب التالي:
     ```javascript
     const dailyProfitCents = Math.round(dailyRevenueCents * 0.2); // تقدير هامش ربح 20%
     ```
     هذا يعني أن الأرباح اليومية المعروضة للمالك هي أرقام وهمية تماماً ولا تستند إلى تكلفة البضاعة المباعة (COGS) الحقيقية للمنتجات.
   - **الخطورة**: **عالية جداً (High / Business Logic)**.

### 2.2 خطة الإصلاح (Remediation Plan)

- [ ] مراجعة وتحديث `server/services/posService.js` لكتابة `amountCents` و `debitCents` و `creditCents` كأعداد صحيحة `INTEGER` حصراً وإلغاء أي اعتماد على أعمدة `REAL`.
- [ ] استبدال نسبة 20% التقديرية في `server/services/statsService.js` بحساب فعلي يعتمد على `SUM(item.qty * (item.sellPriceCents - item.costPriceCents))` المخزن في تفاصيل المعاملات.
- [ ] إضافة اختبارات انحدار (Regression Tests) تضمن عدم السماح بأي قيمة غير صحيحة للأموال.

---

## 🛒 المرحلة 3: نقطة البيع، المرتجعات والعتاد (POS, Returns & Hardware)

### 3.1 الثغرات والأخطاء المكتشفة

1. **اختناق شديد في استرجاع المنتجات (N+1 / Full-Table Scan)**:
   - **الملف**: [`server/routes/posRoutes.js`](file:///c:/Users/amine/SuperPOS_shop/server/routes/posRoutes.js#L342-L346)
   - **الخلل**: عند التحقق من كميات المرتجعات في مسار `/returns`، يتم جلب **كل** مستندات المرتجعات في تاريخ النظام بالكامل عبر:
     ```javascript
     const existingReturns = db
       .prepare(`SELECT details FROM documents WHERE type = 'return'`)
       .all();
     ```
     ثم فك تشفير الـ JSON في الذاكرة عبر حلقة تكرارية لكل صنف مرتجع! مع نمو النظام إلى آلاف العمليات، ستتجمد نقطة البيع تماماً عند محاولة عمل إرجاع.
   - **الخطورة**: **عالية جداً (Performance Bottleneck / Scalability)**.

2. **أزرار فحص العتاد وهمية ولا تتصل بالأجهزة (Mock Hardware Actions)**:
   - **الملف**: [`src/modules/Settings/pages/HardwareSettings.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Settings/pages/HardwareSettings.tsx#L182-L215)
   - **الخلل**: أزرار "طباعة تجريبية"، "فتح درج النقود"، و"فحص الاتصال" تعتمد على `setTimeout` لمدة ثانية واحدة فقط مع إظهار رسالة نجاح خادعة للمستخدم دون استدعاء خدمات الطباعة الحقيقية الموجودة في `printerService.ts`.
   - **الخطورة**: **متوسطة (Fake Feature / Bad UX)**.

### 3.2 خطة الإصلاح (Remediation Plan)

- [ ] استبدال الفحص الشامل في مسار `/returns` باستعلام SQL مباشر يجمع الكميات المرتجعة لنفس الفاتورة المحددة:
      `WHERE type = 'return' AND parentDocumentId = ?`
- [ ] ربط دوال فحص العتاد في `HardwareSettings.tsx` بخدمة `printerService.ts` وإرسال أوامر ESC/POS حقيقية لمنفذ الطابعة ودرج النقود.

---

## 📦 المرحلة 4: المخزون والوجبات وصلاحية المنتجات (Inventory & Batches)

### 4.1 الثغرات والأخطاء المكتشفة

1. **تزامن المخزون عند البيع دون اتصال (Offline Inventory Drift)**:
   - **الملف**: [`src/modules/POS/hooks/useCart.ts`](file:///c:/Users/amine/SuperPOS_shop/src/modules/POS/hooks/useCart.ts) ومكتبة Dexie.
   - **الخلل**: عند إتمام المبيعات دون اتصال، يتم خصم الكمية محلياً في Dexie، ولكن لا توجد آلية حجز وجبات (Batch Reservation) بحسب الصلاحية (FEFO) تمنع بيع نفس الوجبة في حال وجود أجهزة متعددة متصلة بالشبكة المحلية.
   - **الخطورة**: **متوسطة (Data Integrity / Multi-device)**.

2. **قراءة حقول الأسعار القديمة في مسارات المخزون**:
   - **الملف**: `server/routes/inventoryRoutes.js`
   - **الخلل**: بقاء استدعاءات `readMoneyCents` كحلول بديلة لقراءة القيم القديمة بدلاً من قراءة `costPriceCents` و `sellPriceCents` مباشرة.
   - **الخطورة**: **متوسطة (Technical Debt)**.

### 4.2 خطة الإصلاح (Remediation Plan)

- [ ] تفعيل التحقق الصارم من الوجبات (Batch Allocation) بحسب تاريخ الانتهاء الأقرب (FEFO) أثناء مزامنة الفواتير.
- [ ] تنظيف مسارات المخزون من الدوال الاحتياطية وإلزام قراءة وحفظ السنتات حصراً.

---

## 👥 المرحلة 5: العملاء، الديون ودفتر الأستاذ (Customers, Debts & Ledger)

### 5.1 الثغرات والأخطاء المكتشفة

1. **إمكانية تجاوز سقف الائتمان (Credit Limit Bypass) في وضع عدم الاتصال**:
   - **الملف**: [`src/modules/POS/components/Modals/CheckoutModal.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/POS/components/Modals/CheckoutModal.tsx)
   - **الخلل**: فحص الحد الائتماني يتم برمجياً في الواجهة استناداً إلى آخر رصيد مخزن في Dexie. إذا كان العميل قد استدان من جهاز آخر ولم تتم مزامنة المعاملة بعد، يمكن للكاشير إتمام الدين محلياً وتجاوز السقف المحدد للمشتري.
   - **الخطورة**: **متوسطة إلى عالية (Credit Risk)**.

2. **توازن القيد المزدوج في دفتر الأستاذ (Double-Entry Balance)**:
   - **الملف**: `server/services/ledger.service.js`
   - **الخلل**: الحاجة للتأكد الدائم قبل أي حفظ من أن مجموع `debitCents === creditCents` على مستوى القيد، ومنع إدراج قيود غير متوازنة تحت أي ظرف.
   - **الخطورة**: **عالية مالياً**.

### 5.2 خطة الإصلاح (Remediation Plan)

- [ ] إضافة إشعار تحذيري صارم للكاشير عند البيع بالدين في وضع عدم الاتصال يوضح أن الحد الائتماني قد لا يكون محدثاً.
- [ ] وضع قيد فحص فوري على مستوى SQLite يمنع حفظ أي دفعة في دفتر الأستاذ ما لم يكن القيد متوازناً تماماً.

---

## 🏛️ المرحلة 6: الخزينة، المصاريف والنسخ الاحتياطي (Treasury, Expenses & Backups)

### 6.1 الثغرات والأخطاء المكتشفة

1. **فقدان بيانات الإيداع اليدوي في الخزينة (Silent Data Loss)**:
   - **الملف**: [`src/modules/Treasury/index.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Treasury/index.tsx#L113-L115)
   - **الخلل**: عند النقر على "إيداع" وإدخال البيانات في نافذة `handleDeposit`، يقوم الكود بإنشاء المستند والقيد وحفظهما في الذاكرة عبر Zustand store **فقط**! لا يتم استدعاء خادم الـ API ولا إدراجه في طابور Dexie للمزامنة. بمجرد تحديث الصفحة (F5)، يختفي الإيداع تماماً ولا يظهر في الخزينة!
   - **الخطورة**: **حرجة جداً (Data Loss / Loss of Funds Record)**.

2. **النسخ الاحتياطي اليدوي وهمي ولا ينشئ ملفات (Fake Backup)**:
   - **الملف**: [`src/modules/Settings/pages/BackupSettings.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Settings/pages/BackupSettings.tsx#L96-L105)
   - **الخلل**: الدالة `handleManualBackup` تقوم بما يلي:
     ```typescript
     await new Promise(resolve => setTimeout(resolve, 2000));
     toast.success('تم إنشاء نسخة احتياطية بنجاح');
     ```
     دون استدعاء نقطة النهاية في الخادم `server/services/backupService.js` التي تقوم بالنسخ الحقيقي (`VACUUM INTO`).
   - **الخطورة**: **حرجة تشغيلياً (Critical / False Sense of Security)**.

### 6.2 خطة الإصلاح (Remediation Plan)

- [ ] ربط `handleDeposit` و `handleWithdraw` في الخزينة بطابور المزامنة `enqueue()` وإرسالها إلى مسار `/api/treasury/transactions`.
- [ ] ربط زر النسخ الاحتياطي اليدوي بالمسار الفعلي `/api/settings/backup/create` وتنزيل ملف النسخة أو حفظه في المسار المحدد مع فحص النزاهة (`PRAGMA integrity_check`).

---

## 🔄 المرحلة 7: محرك المزامنة، الأداء دون اتصال وبوابة الجودة (Sync Engine & Ratchet)

### 7.1 الثغرات والأخطاء المكتشفة

1. **معالجة أخطاء طابور المزامنة التراكمية (Sync Queue Starvation)**:
   - **الملف**: `src/shared/services/syncQueue.ts`
   - **الخلل**: في حال فشل عنصر في المزامنة بسبب خطأ في التحقق (Validation Error 400)، قد يتوقف الطابور عن المعالجة أو يعيد المحاولة بشكل لا نهائي مما يؤخر مزامنة الفواتير السليمة التالية.
   - **الخطورة**: **عالية (Sync Blocking)**.

2. **انضباط بوابة الجودة وضمان عدم كسر Ratchet**:
   - **الملف**: `quality-baseline.json` و `scripts/typecheck-ratchet.mjs`
   - **الخلل**: أي تعديل في الملفات يجب أن يحافظ بدقة على عدد أخطاء التايب سكريبت الحالية دون زيادة، مع تشغيل الفحص الكامل `npm run verify:ci` بعد كل مرحلة.

### 7.2 خطة الإصلاح (Remediation Plan)

- [ ] إضافة آلية `Dead Letter Queue (DLQ)` للعناصر التي تفشل بعد 5 محاولات مع إشعار للمدير، لضمان استمرار الطابور في معالجة الفواتير الأخرى.
- [ ] تنفيذ الإصلاحات مرحلة بمرحلة على فروع مستقلة انطلاقاً من `SuperPOS_dev` وتأكيد سلامة البوابة `npm run verify:ci` قبل كل دمج.

---

## 📋 جدول الأولويات وتوزيع الفروع المقترحة

| المرحلة                                         | الأولوية  | الفرع المقترح                  | الملفات المستهدفة                          |
| :---------------------------------------------- | :-------: | :----------------------------- | :----------------------------------------- |
| **المرحلة 1: الأمان العام والمصادقة**           | 🔴 عاجلة  | `fix/q77-p1-auth-security`     | `App.tsx`, `ImportCenterSettings.tsx`      |
| **المرحلة 2: الخزينة والنسخ الاحتياطي**         | 🔴 عاجلة  | `fix/q77-p2-treasury-backup`   | `Treasury/index.tsx`, `BackupSettings.tsx` |
| **المرحلة 3: النواة المالية وإحصائيات الأرباح** | 🔴 عاجلة  | `fix/q77-p3-pos-cents-stats`   | `posService.js`, `statsService.js`         |
| **المرحلة 4: تصحيح أداء المرتجعات والعتاد**     | 🟡 متوسطة | `fix/q77-p4-returns-hardware`  | `posRoutes.js`, `HardwareSettings.tsx`     |
| **المرحلة 5: المخزون والوجبات (FEFO)**          | 🟡 متوسطة | `fix/q77-p5-inventory-batches` | `inventoryRoutes.js`, `useCart.ts`         |
| **المرحلة 6: دفتر الأستاذ والائتمان**           | 🟡 متوسطة | `fix/q77-p6-ledger-credit`     | `ledger.service.js`, `CheckoutModal.tsx`   |
| **المرحلة 7: محرك المزامنة وموثوقية الطابور**   | 🟢 عادية  | `fix/q77-p7-sync-dlq`          | `syncQueue.ts`                             |

---

> [!TIP]
> يوصى بالبدء الفوري في **المرحلة 1 والمرحلة 2** نظراً لوجود ثغرة مسح البيانات محلياً وفقدان عمليات إيداع الخزينة، ثم الانتقال تباعاً للمراحل التالية بعد التحقق من نجاح الاختبارات في كل مرحلة.
