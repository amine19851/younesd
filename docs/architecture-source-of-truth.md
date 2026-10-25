# تقرير التدقيق المعماري: مصدر الحقيقة وتدقيق جرد الهاتف المحمول

# Architecture Audit: Source of Truth (Dexie vs SQLite) & Mobile Stock Count (ARCH-0)

- **التاريخ:** 2026-10-25
- **الفرع:** `docs/arch-source-of-truth`
- **نقطة الانطلاق (Base Commit):** `8befbcb7fc941c143d092ac2853205378e8b1466`
- **نوع المهمة:** توثيق وتدقيق معماري خالص (Documentation & Architecture Audit Only - لا تغيير في الكود التنفيذي).

---

## الجزء الأول (Part A): مصدر الحقيقة (Dexie vs SQLite)

### 1. خريطة الكيانات والبيانات (Entity Mapping)

يوضح الجدول التالي مسار القراءة والكتابة لكل كيان في النظام، مع تحديد ما إذا كان التعامل يتم عبر قاعدة بيانات المتصفح المحلية (Dexie IndexedDB)، أو مخزن الحالة في الذاكرة (Zustand Store)، أو الخادم المركزي (SQLite عبر Express API).

| الكيان (Entity)                           | مكان القراءة في الواجهة (UI Read)                                     | استشهادات القراءة (Cite Read)                                                                         | مكان الكتابة من الواجهة (UI Write)                                                                  | استشهادات الكتابة (Cite Write)                                                                                                           | طبيعة التزامن (Sync Nature)         |
| :---------------------------------------- | :-------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| **المنتجات (`products`)**                 | Dexie عند الإقلاع ثم Zustand؛ وتُحدّث عبر API عند الاتصال والـ Socket | `src/store/slices/settingsSlice.ts:77`<br>`src/App.tsx:375`<br>`src/hooks/useRealtimeSync.ts:99`      | كلا الطرفين (Dual-Write): كتابة محلية متفائلة في Dexie + Zustand، وإرسال إلى خادم SQLite عبر Outbox | `src/modules/Sales/POS/hooks/useCheckoutSubmit.ts:228-236`<br>`src/store/slices/inventorySlice.ts:54-66,89`                              | متفائل محلياً + Delta عبر WebSocket |
| **الزبائن (`customers`)**                 | Dexie عند الإقلاع ثم Zustand؛ وتُحدّث عبر API عند الاتصال والـ Socket | `src/store/slices/settingsSlice.ts:78`<br>`src/App.tsx:369`<br>`src/hooks/useRealtimeSync.ts:133`     | كلا الطرفين: تحديث الرصيد محلياً في Dexie + Zustand، وحفظ العميل عبر `/api/customers`               | `src/modules/Sales/POS/hooks/useCheckoutSubmit.ts:247`<br>`src/App.tsx:386`                                                              | متفائل محلياً + Socket Broadcast    |
| **الموردون (`suppliers`)**                | Dexie عند الإقلاع ثم Zustand؛ وجلب أولي وتحديث عبر Socket             | `src/store/slices/settingsSlice.ts:107`<br>`src/hooks/useRealtimeSync.ts:63,100`                      | خادم SQLite عبر `/api/suppliers` ثم تحديث Dexie + Zustand                                           | `src/store/slices/procurementSlice.ts:34`<br>`src/hooks/useRealtimeSync.ts:137`                                                          | Server-first ثم Dexie cache         |
| **المعاملات (`transactions`)**            | Dexie عند الإقلاع؛ وتتجاوزها قراءة `localStorage` عند بدء التشغيل!    | `src/store/slices/settingsSlice.ts:104`<br>`src/App.tsx:391`                                          | Dexie + Zustand فقط (جدول مهجور في الباك إند)                                                       | `src/store/slices/salesSlice.ts:39`                                                                                                      | كيان مهجور (Legacy Local)           |
| **دفتر الأستاذ (`ledger`)**               | Dexie عند الإقلاع ثم Zustand؛ وجلب مركزي من `/api/ledger`             | `src/store/slices/settingsSlice.ts:105`<br>`src/App.tsx:370`                                          | كلا الطرفين: قيود متفائلة في Dexie، والقيود الحقيقية في SQLite عبر الباك إند                        | `src/modules/Sales/POS/hooks/useCheckoutSubmit.ts:226`<br>`src/store/slices/treasurySlice.ts:39`<br>`server/services/posService.js:585`  | ازدواجية وانقسام في القيود          |
| **المستندات (`documents`)**               | Dexie عند الإقلاع ثم Zustand؛ وجلب مركزي من `/api/documents`          | `src/store/slices/settingsSlice.ts:106`<br>`src/App.tsx:371`                                          | كلا الطرفين: إنشاء مستند متفائل محلياً في Dexie، والمستند المالي الحقيقي في SQLite                  | `src/modules/Sales/POS/hooks/useCheckoutSubmit.ts:225`<br>`src/store/slices/inventorySlice.ts:96`<br>`server/services/posService.js:219` | ازدواجية معرفات المستندات           |
| **أوامر الشراء (`purchase_orders`)**      | Dexie عند الإقلاع ثم Zustand فقط                                      | `src/store/slices/settingsSlice.ts:108`<br>`src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx:40` | Dexie محلياً فقط! (لا ترسل للباك إند إطلاقاً)                                                       | `src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx:157`<br>`src/store/slices/procurementSlice.ts:40`                                 | محلي معزول بالكامل (Dexie Only)     |
| **فواتير الموردين (`supplier_invoices`)** | Dexie عند الإقلاع ثم Zustand فقط                                      | `src/store/slices/settingsSlice.ts:109`                                                               | Dexie محلياً عبر الشريحة                                                                            | `src/store/slices/procurementSlice.ts:46`                                                                                                | محلي معزول بالكامل (Dexie Only)     |
| **السلال المعلقة (`held carts`)**         | Dexie عند الإقلاع كبديل Offline؛ وتُجلب من `/api/carts/suspended`     | `src/store/slices/settingsSlice.ts:79`<br>`src/modules/Sales/POS/HeldCartsPanel.tsx:25`               | كلا الطرفين: تعليق في خادم SQLite + كاش في Dexie محلياً                                             | `src/modules/Sales/POS/index.tsx:104`<br>`src/store/slices/salesSlice.ts:47-54`                                                          | Server-First مع كاش Dexie للطوارئ   |
| **الإعدادات (`settings`)**                | الخادم عبر `/api/settings` + `localStorage` + Zustand                 | `src/App.tsx:372`<br>`src/modules/Settings/pages/*`                                                   | الخادم المركزي SQLite عبر `/api/settings`                                                           | `src/modules/Settings/pages/*`<br>`server/routes/systemRoutes.js:28`                                                                     | لا وجود له في Dexie (Server + LS)   |
| **المستخدمون (`users`)**                  | الخادم عبر `/api/auth/users` و `/api/auth/session`                    | `server/routes/auth.routes.js:9,20`<br>`src/store/slices/authSlice.ts`                                | الخادم المركزي SQLite عبر `/api/users` و `/api/auth/*`                                              | `server/routes/usersRoutes.js`<br>`server/routes/auth.routes.js`                                                                         | لا وجود له في Dexie (Server Only)   |
| **الورديات (`shifts`)**                   | الخادم عبر `/api/shifts/current` و `/api/shifts`                      | `server/routes/shift.routes.js:13,29`<br>`src/modules/Settings/pages/ShiftsSettings.tsx`              | الخادم المركزي SQLite عبر `/api/shifts/open`, `/close`                                              | `server/routes/shift.routes.js:38,62`                                                                                                    | لا وجود له في Dexie (Server Only)   |

---

### 2. آلية التزامن بين Dexie و SQLite (Sync Mechanism)

#### أ. من يكتب فوق من؟ (Who overwrites whom?)

- **عند الإقلاع (Boot Sequence):**
  1. **المرحلة الأولى (`src/App.tsx:347` -> `loadData`):** يقرأ التطبيق فوراً من Dexie إلى Zustand عبر دالتي `loadCoreData` و `loadBackgroundData`. في هذه اللحظة، تعرض الشاشة البيانات المخزنة محلياً في المتصفح.
  2. **المرحلة الثانية (`src/App.tsx:359` -> `initAndLoadData`):** بمجرد توفر اتصال ومصادقة، يرسل التطبيق طلبات HTTP لجلب المنتجات والزبائن ودفتر الأستاذ والمستندات من خادم SQLite.
  3. **الاستبدال:** تُستبدل بيانات Zustand كلياً بالبيانات القادمة من السيرفر.
  4. **الكتابة في Dexie:** يستدعي الكود `db.products.bulkPut(parsedProducts)` و `db.customers.bulkPut(custRes)`.
     - **خلل جوهري:** تابع `bulkPut` يقوم بعملية (Upsert) بناءً على المعرف `id`. إذا تم حذف منتج أو زبون من السيرفر، فإن `bulkPut` **لا يحذفه من Dexie**، بل يظل العنصر المحذوف موجوداً في Dexie كعنصر "شبح" (Zombie Record).

#### ب. ماذا يحدث عند إعادة التشغيل (Restart)؟

- إذا كان السيرفر يعمل: تبدأ الشاشة ببيانات Dexie القديمة لجزء من الثانية ثم تُحدّث ببيانات SQLite.
- إذا كان السيرفر مطفأ (Offline): يظل التطبيق يعمل بالكامل على بيانات Dexie المحلية، وتتراكم العمليات الجديدة في جدول `outbox`.

#### ج. ماذا يحدث عند فتح تبويبين في نفس المتصفح (Two Browser Tabs)؟

- يشترك التبويبان في نفس قاعدة Dexie ونفس الـ WebSocket.
- إذا أجرى التبويب (1) عملية بيع:
  - يُحدّث التبويب (1) حالته المحلية في الذاكرة (Zustand) ويُخزّن في Dexie.
  - يُرسل الطلب إلى السيرفر، وعند نجاح العملية، يبث السيرفر حدث `products_delta` عبر Socket.io.
  - يستقبل التبويب (2) الحدث ويُحدّث ذاكرته وDexie.
  - **حالة الفشل:** العمليات التي لا تبث أحداث Socket (مثل تعليق سلة في حالة عدم الاتصال، أو تغييرات أوامر الشراء المحلية) لا يعلم عنها التبويب الثاني شيئاً حتى إعادة التحميل، لعدم وجود ربط مباشر عبر `BroadcastChannel` أو `dexie-observable`.

#### د. ماذا يحدث عند مسح كاش المتصفح (Cleared Browser Cache)؟

- تُمسح قاعدة بيانات IndexedDB بالكامل (`YounesPOS_DB`).
- **خطر داهم:** يُمسح جدول صندوق الصادر `outbox` بالكامل! أي عمليات بيع أو حركات تمت أثناء انقطاع الشبكة ولم تصل للسيرفر بعد **تضيع نهائياً دون أي إمكانية للاسترجاع**.
- عند إعادة الفتح: يتم تحميل البيانات من الصفر من خادم SQLite وتعبئة Dexie من جديد.

#### هـ. ماذا يحدث على جهاز ثانٍ (Second Device / LAN Client)؟

- يمتلك الجهاز الثاني قاعدة Dexie منفصلة تماماً وخاصة بمتصفحه.
- البيانات المحلية المعزولة (مثل أوامر الشراء `purchase_orders` المنشأة من الجهاز الأول، أو العمليات غير المتزامنة في الـ Outbox) لا وجود لها على الجهاز الثاني.
- يعتمد التزامن بين الجهازين بالكامل على بثوث Socket.io من السيرفر المركزي.

---

### 3. سيناريوهات تباين الأرقام بين الواجهة والسيرفر (Discrepancy Scenarios)

1. **العناصر المحذوفة كأشباح في المتصفح (`Zombie Records`) — [مؤكد CONFIRMED]:**
   - _السبب:_ استخدام `bulkPut` في `src/App.tsx:381` بدلاً من مسح وإعادة بناء الجدول. إذا حذف المشرف منتجاً من جهاز السيرفر، يظل المنتج ظاهراً في واجهة الكاشير عند انقطاع الاتصال أو قبل اكتمال طلب الجلب.
2. **ازدواجية وتناقض معرفات الفواتير وقيود الدفتر عند البيع — [مؤكد CONFIRMED]:**
   - _السبب:_ في `src/modules/Sales/POS/hooks/useCheckoutSubmit.ts:196-227`، يُنشئ المتصفح معرف مستند محلي (`DOC-YYYYMMDD-...`) وقيود أستاذ متفائلة ويحفظها في Dexie. بينما يُنشئ السيرفر في `server/services/posService.js:219` معرّفاً مختلفاً تماماً (`DOC-SAL-UUID`) وقيود أستاذ محسوبة بسنتات الـ COGS الحقيقية (`LED-${docId}-COGS`). تصبح قاعدة Dexie محتوية على وثائق وأرقام لا تطابق قاعدة بيانات السيرفر إطلاقاً.
3. **انعزال مشتريات وفواتير الموردين بالكامل — [مؤكد CONFIRMED]:**
   - _السبب:_ في `src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx:157`، استدعاء `setPurchaseOrders` يكتب في Dexie `db.purchase_orders` فقط، دون استدعاء أي نقطة نهاية في السيرفر. جدول `purchase_orders` في SQLite يظل فارغاً تماماً بينما تعرض الواجهة أوامر شراء مكتملة.
4. **فواتير الصندوق الصادر المعزولة (`Dead-letter Quarantine`) — [مؤكد CONFIRMED]:**
   - _السبب:_ عند إجراء بيع في وضع الأوفلاين، تخصم الواجهة المخزون محلياً فوراً. إذا واجهت الفاتورة خطأ تحقق دائماً (مثل 400 بسبب تضارب أسعار أو قيود مالية) واستقرت في حالة `deadletter`، تظل الواجهة عارضة للمخزون الناقص وللفاتورة الناجحة محلياً، بينما السيرفر لم يسجل البيع ولم يخصم المخزون.
5. **البيع المتزامن لنفس القطعة الأخيرة من جهازين — [مؤكد CONFIRMED]:**
   - _السبب:_ منتج رصيده 1. يبيعه الكاشير (أ) والكاشير (ب) في نفس اللحظة متفائلاً. ينجح البيع لدى الأول، ويفشل لدى الثاني على السيرفر بخطأ `InsufficientStockError`. يكون الكاشير الثاني قد طبع وصلاً للزبون محلياً وخصم المخزون من شاشته بينما رُفضت العملية على السيرفر.
6. **قراءة المعاملات من التخزين المحلي (`localStorage`) — [مؤكد CONFIRMED]:**
   - _السبب:_ السطر `src/App.tsx:391` يقرأ المعاملات من `localStorage.getItem('younes_transactions')`. أي تغيير في قاعدة البيانات لا ينعكس إذا كان التخزين المحلي قديماً.
7. **انقطاع اتصال الشبكة أثناء إرسال Outbox مع تأكيد السيرفر — [محتمل POSSIBLE]:**
   - _السبب:_ السيرفر ينفذ العملية، لكن استجابة HTTP تسقط بسبب انقطاع لحظي. يعيد الـ Outbox المحاولة بنفس مفتاح الـ Idempotency. تم ضبط أغلب المسارات لتكون متطابقة التكرار (Idempotent)، لكن أي مسار غير محمي سيكرر العملية.

---

### 4. التوصية المعمارية الصغرى لجعل السيرفر مصدر الحقيقة الوحيد (Proposal)

لتحقيق مبدأ **مصدر الحقيقة الأحادي (Single Source of Truth - SSOT)** بأقل قدر من التدخل الجراحي:

1. **تحويل Dexie من مخزن سلطوي (Authoritative Store) إلى كاش قراءة فقط وصندوق صادر (Read-Through Ephemeral Cache + Outbox):**
   - إلغاء التوليد المحلي المتفائل للفواتير وقيود الأستاذ (`newDoc` و `entries`) في `useCheckoutSubmit.ts`.
   - لا يُسجل المستند المالي ورقم الفاتورة في شاشات التقارير والأستاذ إلا بعد وروده رسمياً من استجابة السيرفر أو عبر بث الـ Socket.
2. **استبدال استراتيجية `bulkPut` التراكمية بالاستبدال الكامل للبيانات الحيوية:**
   - عند الإقلاع أو استعادة الاتصال: تفريغ وإعادة ملء جدول المنتجات والزبائن (`await db.products.clear(); await db.products.bulkPut(serverProducts)`) لضمان التخلص من السجلات الشبحية (`Zombie Records`).
3. **ربط أوامر الشراء بالخادم المركزي:**
   - توجيه شاشة `PurchaseOrdersTab` لاستدعاء مسارات السيرفر بدلاً من الاقتصار على Dexie.

---

## الجزء الثاني (Part B): تدقيق جرد الهاتف المحمول (Mobile Stock Count Audit)

### 1. تتبع المسار الكامل للبيانات (End-to-End Data Flow)

يمر جرد المخزون من الهاتف المحمول بالخطوات التالية:

1. **تسجيل الجهاز (`Device Registration`):**
   - عبر `POST /api/mobile/register` في [`server/routes/mobileSyncRoutes.js:14`](file:///d:/SuperPOS_home/server/routes/mobileSyncRoutes.js).
   - يتطلب دور المشرف (`requireRole('admin')`). يسجل الجهاز في جدول `mobile_devices` مع تفعيل `is_active = 1`.
2. **جلب المنتجات (`Pull Products`):**
   - عبر `GET /api/mobile/pull` في [`server/routes/mobileSyncRoutes.js:82`](file:///d:/SuperPOS_home/server/routes/mobileSyncRoutes.js).
   - يُرجع الباركود، الاسم، فئة المنتج، وأسعار البيع بالسنتات.
3. **المسح والجرد على الهاتف (`Blind Counting`):**
   - في [`mobile/src/app/index.tsx`](file:///d:/SuperPOS_home/mobile/src/app/index.tsx): يمسح العامل الباركود بواسطة الكاميرا، فيضاف إلى مصفوفة الذاكرة `scannedItems` في [`mobile/src/store/inventoryStore.ts`](file:///d:/SuperPOS_home/mobile/src/store/inventoryStore.ts) بكمية 1 لكل مسحة.
4. **دفع الأحداث (`Push Events`):**
   - يستدعي التطبيق `pushUnsyncedItems` في [`mobile/src/services/syncService.ts:4`](file:///d:/SuperPOS_home/mobile/src/services/syncService.ts).
   - تُرسل الأحداث ككائنات من نوع `inventory_count` مع الباركود والكمية.
5. **استقبال وتخزين الأحداث على الخادم (`sync_events`):**
   - في [`server/routes/mobileSyncRoutes.js:35`](file:///d:/SuperPOS_home/server/routes/mobileSyncRoutes.js): يتحقق المسار من أن `device_id` نشط في `mobile_devices`، ثم يدرج الأحداث في جدول `sync_events` بحالة `'pending'`.
6. **معالجة الأحداث عبر الخلفية (`mobileSyncProcessorService`):**
   - عامل الخلفية في [`server/services/mobileSyncProcessorService.js:8`](file:///d:/SuperPOS_home/server/services/mobileSyncProcessorService.js) يفحص `sync_events` كل 5 ثوانٍ، ويحول حالة الحدث إلى `'processing'`، ثم يدرج سطراً في جدول `pending_mobile_counts`:
     ```sql
     INSERT INTO pending_mobile_counts (event_id, device_id, barcode, counted_quantity, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ...);
     ```
   - ويُحدّث حالة الحدث في `sync_events` إلى `'processed'`.
7. **المرحلة التالية المجهولة (`???`):**
   - **النتيجة الصادمة والمؤكدة:** **لا يوجد أي شيء إطلاقاً بعد ذلك (NOTHING DOES)!**
   - لا يوجد أي مسار في الباك إند، ولا أي واجهة في الديسكتوب، ولا أي خدمة برمجية تقوم بقراءة جدول `pending_mobile_counts`، أو مراجعته، أو اعتماده، أو مقارنته بالمخزون الفعلي، أو تحويله إلى تسوية مخزون (`inventory_adjustments` أو `stock_ledger`)!
   - تنتهي البيانات في جدول `pending_mobile_counts` بحالة `'pending'` إلى الأبد في طريق مسدود (Dead-End Pipeline).

---

### 2. تدقيق الأمان والمصادقة (Auth & LAN Security)

- **هل مسارات `/api/mobile/push` و `/pull` محمية بما يتجاوز `device_id`؟**
  - **نعم:** بفضل وجود الحارس العام `app.use('/api', authMiddleware)` في [`server/index.js:75`](file:///d:/SuperPOS_home/server/index.js).
  - لأن مسارات `/mobile/*` **ليست مدرجة** في قائمة الاستثناءات العامة `PUBLIC_PATHS` في [`server/middleware/auth.js:11`](file:///d:/SuperPOS_home/server/middleware/auth.js)، فإن أي طلب مرسل إلى `/api/mobile/push` أو `/pull` دون ترويسة `Authorization: Bearer <JWT>` صالحة أو كوكي جلسة مرفوض فوراً بكود `401 Login token required`.
- **هل يمكن لمهاجم على الشبكة المحلية (LAN Attacker) إرسال أحداث جرد؟**
  - إذا لم يكن لدى المهاجم رمز JWT صالح: **لا يمكنه ذلك** (يُرفض بـ 401).
  - إذا كان لدى المهاجم رمز JWT صالح (مثل مستخدم عادي أو كاشير) ولكنه يستخدم `device_id` وهمي غير مسجل: **يُرفض بـ 403** (`Device is not registered or is blocked`).
  - **الثغرة:** إذا حصل المهاجم على أي رمز JWT صالح وعرف معرّف جهاز مسجل مسبقاً (وهو معرّف نصي عادي مثل `device-expo-1` يسهل تخمينه)، يمكنه إرسال أحداث جرد غير محدودة لأن مسار `/push` لا يتحقق من دور المستخدم (`requireRole`) بل يكتفي بفحص `device_id`.

---

### 3. تدقيق حالات الحافة والخلل البرمجي (Edge Cases & Bugs)

1. **خلل عدم تطابق الروابط (URL Mismatch Bug):**
   - تطبيق الهاتف في [`mobile/src/services/syncService.ts:11`](file:///d:/SuperPOS_home/mobile/src/services/syncService.ts) يرسل إلى `/api/mobile/sync/push`، وشاشة الإعدادات تفحص `/api/mobile/sync/health`.
   - بينما السيرفر في [`server/index.js:146`](file:///d:/SuperPOS_home/server/index.js) يثبت المسار على `/api/mobile` ومساراته الفعلية هي `/api/mobile/push` و `/api/mobile/health`.
   - **النتيجة:** التطبيق يفشل عملياً ويعطي `404 Not Found` عند كل محاولة اتصال أو مزامنة ما لم يتم تصحيح الرابط!
2. **خلل عدم تطابق أسماء الحقول ومفتاح الحدث (`device_id` vs `deviceId`):**
   - تطبيق الهاتف يرسل `{ deviceId: '...' }` (camelCase) بينما مسار السيرفر يطلب `const { device_id, events } = req.body;` (snake_case). يفشل الطلب فوراً بكود `400 Invalid payload format`.
   - أحداث الهاتف لا تُرفق `event_id` ولا `created_at`. وحيث أن عمود `event_id` في جدول `sync_events` معرف كـ `PRIMARY KEY NOT NULL`، فإن الإدراج سيفشل بكسر قيود قاعدة البيانات.
3. **تكرار الباركود والمسح المتعدد (Duplicate Scans):**
   - التطبيق لا يُجمّع الكميات عند مسح نفس الباركود أكثر من مرة؛ كل مسحة تُنشئ سطراً جديداً بكمية 1.
   - عند إرسالها، تُدرج أسطر منفصلة في `pending_mobile_counts`. لا توجد آلية تجميع تمنع تشتت الحسابات.
4. **الباركود غير المعروف (Unknown Barcodes):**
   - لا يوجد أي تحقق في السيرفر أو الهاتف من وجود الباركود في جدول `products`. أي رمز باركود عشوائي يُقبل ويدخل جدول الانتظار.
5. **القيم السالبة وغير الرقمية:**
   - غياب تام للتحقق (`Validation`) من أن `counted_quantity` رقم موجب منطقي؛ يمكن حقن قيم سالبة أو نصوص داخل الحقل.
6. **الجرد أثناء حركة البيع النشطة (`Stale System Quantity`):**
   - مسح الهاتف هو جرد أعمى (`Blind Count`).
   - جدول `pending_mobile_counts` لا يأخذ لقطة لحظية (`Snapshot`) لرصيد النظام وقت المسح.
   - إذا تم بيع 5 قطع بين لحظة مسح العامل للجرد ولحظة مراجعة المشرف، سيحدث انحراف وهمي في المخزون (Phantom Discrepancy).

---

### 4. جاهزية العمل دون اتصال والشاشات الموجودة (Offline & Screens)

- **هل يعمل تطبيق الهاتف دون اتصال ويعيد المحاولة بأمان؟**
  - **لا، التطبيق غير آمن أوفلاين إطلاقاً:**
  - مخزن الجرد [`mobile/src/store/inventoryStore.ts`](file:///d:/SuperPOS_home/mobile/src/store/inventoryStore.ts) مبني عبر Zustand في الذاكرة العشوائية فقط، **دون استخدام وسيط التخزين المستمر (`AsyncStorage`)**.
  - إذا أُغلق التطبيق أو أعاد نظام أندرويد تشغيله أثناء انقطاع الشبكة، **تُمحى جميع العناصر الممسوحة فوراً وتفقد تماماً**.
  - لا توجد آلية إعادة محاولة تلقائية بـ Backoff؛ الزر يتطلب ضغطاً يدوياً.
- **الشاشات الموجودة في `mobile/src/app/`:**
  1. `ScannerScreen` (`index.tsx`): شاشة مسح الباركود بواسطة الكاميرا وإضافة الكميات.
  2. `ReviewScreen` (`review.tsx`): شاشة مراجعة العناصر الممسوحة، وتصنيفها بين متزامن وبانتظار المزامنة، وزر المزامنة اليدوي.
  3. `SettingsScreen` (`settings.tsx`): شاشة إعداد عنوان الخادم، معرف الجهاز، ورمز الـ API.

---

### 5. تدقيق الثغرات والحزم في الهاتف (`mobile/package-lock.json`)

بناءً على الفحص الخام المباشر عبر `npm --prefix mobile audit`:

- **إجمالي الثغرات المسجلة:** **9 ثغرات أمنية**.
- **التفصيل حسب الخطورة:**
  - **حرجة (Critical):** 1 ثغرة (`shell-quote` — ثغرة حقن أوامر طرفية عبر GHSA-pqg4-j6r4-53mv).
  - **عالية (High):** 8 ثغرات (`@expo/cli`, `@expo/code-signing-certificates`, `brace-expansion`, `compression`, `expo`, `node-forge`, `source-map-js`, `zod`).
  - **متوسطة (Moderate):** 0
  - **منخفضة (Low):** 0

---

### 6. المقترح المعماري الأصغر لنظام جرد متكامل وآمن (Minimal Safe Design Proposal)

المقترح الأدنى لسد الفجوة دون تعقيد:

```
[Mobile Device] ──(Blind Count + Session ID)──> [sync_events] ──(Worker)──> [pending_mobile_counts]
                                                                                   │
                                                                                   ▼
                                                                     [Desktop: Review & Diff Screen]
                                                                     (System Stock vs Counted Stock)
                                                                                   │
                                                                       [Owner Approval Button]
                                                                                   │
                                                                                   ▼
                                                                     [Atomic DB Transaction]
                                                                     ├── UPDATE products SET stock
                                                                     └── recordStockLedgerEntry(STOCK-LEDGER-1)
```

1. **جلسة الجرد (`Count Session`):**
   - إنشاء جلسة جرد من الديسكتوب برقم معرّف وحالة (`open`).
   - أخذ لقطة فورية (`Snapshot`) لأرصدة النظام وتكلفة الشراء لجميع المنتجات في الموقع المحدد (`shop` أو `warehouse`).
2. **المسح بالهاتف:**
   - حفظ العناصر الممسوحة محلياً في `AsyncStorage` لضمان عدم ضياعها أوفلاين.
   - تصحيح الروابط وأسماء الحقول وتمرير `session_id`.
3. **شاشة المراجعة وفروقات الجرد (Desktop Review Screen):**
   - مسار `GET /api/inventory/audit-sessions/:id/review`:
     - يعرض جدولاً يجمع الكميات الممسوحة لكل باركود مقارنة بلقطة النظام:
       `[الباركود | اسم المنتج | رصيد النظام | رصيد الجرد | الفارق | القيمة المالية للفارق]`.
     - إمكانية التعديل اليدوي قبل الاعتماد.
4. **الاعتماد والترحيل المالي (Owner Approval via Stock Ledger):**
   - مسار `POST /api/inventory/audit-sessions/:id/approve` (محمي بصلاحية المشرف فقط):
     - يفتح معاملة قاعدة بيانات ذرية واحدة (`db.transaction`).
     - لكل فارق غير صفري:
       - تحديث رصيد المنتج الفعلي في `products`.
       - استدعاء الدالة المركزية الصارمة المعززة في `STOCK-LEDGER-1`:
         `recordStockLedgerEntry(db, { productId, location, qtyChange: diff, valuationRateCents, voucherType: 'Stock Reconciliation', voucherRef: session_id, createdBy })`.
     - تسجيل توثيق الجرد في `inventory_adjustments`.
     - بث حدث التحديث عبر Socket.io (`products_delta`).

---

## الملحق (Appendix): جرد المسارات المثبتة في `server/index.js`

### 1. المسارات المثبتة فعلياً (Live Mounted Routes)

1. `GET /api/health` — مسار الصحة العام (مضمن في السطر 69).
2. `/api` -> `server/routes/aiRoutes.js` (الذكاء الاصطناعي وOCR).
3. `/api` -> `server/routes/inventoryRoutes.js` (مجمّع المسارات الذي يثبت داخلياً: `productRoutes.js`, `inventoryOpsRoutes.js`, `customerRoutes.js`, `purchaseRoutes.js`, `generalRoutes.js`).
4. `/api` -> `server/routes/posRoutes.js` (البيع ونقاط البيع والمرتجعات).
5. `/api` -> `server/routes/systemRoutes.js` (إعدادات النظام، النسخ الاحتياطي، وفحص النظام).
6. `/api` -> `server/routes/phoneRoutes.js` (تكامل الهاتف للكاميرا والباركود).
7. `/api` -> `server/routes/treasuryRoutes.js` (الخزينة، الأصول، الديون، والمصروفات).
8. `/api` -> `server/routes/reportRoutes.js` (التقارير والمؤشرات المالية).
9. `/api/suppliers` -> `server/routes/supplierRoutes.js` (إدارة الموردين).
10. `/api/import` -> `server/routes/importRoutes.js` (استيراد المنتجات وملفات CSV).
11. `/api` -> `server/routes/authRoutes.js` (نظام مصادقة JWT القديم: تسجيل الدخول وكلمة المرور).
12. `/` -> `server/routes/auth.routes.js` (نظام الجلسات والمصادقة الجديد V2: الرمز السري PIN، المستخدمين، واسترداد المشرف).
13. `/api` -> `server/routes/usersRoutes.js` (إدارة المستخدمين والصلاحيات).
14. `/api` -> `server/routes/syncRoutes.js` (مزامنة سطح المكتب).
15. `/api/mobile` -> `server/routes/mobileSyncRoutes.js` (أحداث مزامنة الهاتف Hub-and-Spoke).
16. `/api/mobile` -> `server/routes/mobileRoutes.js` (بوابة الطلبات السريعة واستعلام المخزون بالباركود للهاتف).
17. `/api/shifts` -> `server/routes/shift.routes.js` (إدارة الورديات وإغلاق الكاشير Z-Report).
18. `/` -> `server/routes/suspendedCarts.routes.js` (السلال المعلقة المركزية `/api/carts/suspend`).
19. `/api/hardware` -> `server/routes/hardwareRoutes.js` (الطابعات وقارئات الباركود وأجهزة الدفع).
20. `GET /download-app` — تحميل تطبيق الهاتف APK (مضمن في السطر 213).
21. `/uploads` — الملفات الثابتة والصور المرفوعة.
22. `/` — حزمة الواجهة الأمامية React للديسكتوب (`../dist`).

### 2. تدقيق الملفات المكررة والمهجورة (Duplicate & Orphan Routes)

| الملف                           | الحالة (Status)         | التقييم المعماري والتفاصيل                                                                                                                                      |
| :------------------------------ | :---------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/routes/auth.routes.js`  | **حي (LIVE)**           | مثبت في `server/index.js:138`. يدير المصادقة الحديثة بالجلسات ورمز PIN وسجل المستخدمين.                                                                         |
| `server/routes/authRoutes.js`   | **حي (LIVE)**           | مثبت في `server/index.js:134`. يدير تسجيل دخول JWT التقليدي وكلمات المرور والنسخ الاحتياطي عبر التوكن. يمثل ديناً معمارياً وازدواجية مسارات يجب دمجها مستقبلاً. |
| `server/routes/shift.routes.js` | **حي (LIVE)**           | مثبت في `server/index.js:154`. يدير الورديات الحية المتصلة بقاعدة البيانات وحسابات السنتات بدقة.                                                                |
| `server/routes/shiftRoutes.js`  | **معزول ومهجور (DEAD)** | **غير مثبت إطلاقاً** في `server/index.js`. يحتوي على خلل بنيوي برمجياً، وهو ملف مهجور يجب حذفه للتخلص من اللبس.                                                 |
