<div dir="rtl">

# خريطة المزامنة الشاملة (`PROJECT_REFERENCE/SYNC_MAP.md`)

توثّق هذه الخريطة جميع مسارات المزامنة ثنائية الاتجاه في **SuperPOS** بناءً على الشيفرة الفعلية في المستودع: طابور `Outbox` المحلي (`Dexie`)، نقاط نهاية المزامنة التفاضلية `REST`، قنوات `Socket.IO` اللحظية، مزامنة تطبيق الهاتف، وآليات التراجع وحفظ الهوية المؤقتة.

---

## 1. دورة طابور `Outbox` والعمل دون اتصال (Client -> Server)

- **الملفات المرجعية:** `src/db/outbox.ts`, `src/db/database.ts`, `src/core/sync/syncEngine.ts`, `src/api/client.ts`
- **بنية السجل في `db.outbox`:**
  - `endpoint`: المسار المستهدف (مُطبَّع تلقائياً ليبدأ بـ `/api/` عبر `normalizeEndpoint`).
  - `method`: `'POST' | 'PUT' | 'PATCH' | 'DELETE'`.
  - `idempotencyKey`: معرّف تفرد إلزامي (`uuid()` عند الإنشاء) يُحقن في الجسم وفي ترويسة `Idempotency-Key` عبر `serializePayloadWithIdempotency`.
  - `status`: `'pending' | 'inflight' | 'failed' | 'blocked' | 'deadletter'`.
  - `rollback`: وصف حالة التراجع عند فشل العملية نهائياً.
- **سياسة إعادة المحاولة والحجر الصحي (`flushOutbox`):**
  - `401 Unauthorized`: يتحول الطابور إلى `'blocked'` ويتوقف الدفع مؤقتاً حتى إعادة تسجيل الدخول (`superpos:outbox-blocked`).
  - `403 Forbidden` أو رفض تجاري حتمي (`DETERMINISTIC_BUSINESS_REJECTION_CODES`: `CUSTOMER_BLACKLISTED`, `CREDIT_LIMIT_EXCEEDED`, `INSUFFICIENT_STOCK`, `UNDERPAID_ANONYMOUS`, `PRICE_BELOW_COST`): عزل فوري إلى `'deadletter'` دون استنزاف المحاولات.
  - أخطاء العميل الأخرى (`4xx`، عدا تكرار المعرفات المؤكد `isConfirmedDuplicate409`): بحد أقصى `MAX_CLIENT_RETRIES = 5`.
  - أخطاء الخادم (`5xx` الفعلية فقط، دون احتساب أخطاء الشبكة): بحد أقصى `MAX_SERVER_RETRIES = 20`.
- **توحيد المعرفات المؤقتة (`syncEngine.reconcileIds`):**
  - يستبدل أي معرفات مؤقتة (`tmp-*` / عميلة) بالمعرفات النهائية القادمة من الخادم داخل `db.outbox` والحالة المحلية.
- **آلية التراجع (`syncEngine.rollbackOutboxItem`):**
  - `checkout_optimistic`: يحذف المستند والقيود المؤقتة، يستعيد دين/رصيد الزبون (`parseCustomer`)، ويدمج مخزون كل منتج (`{ ...baseProduct, id: resolvedId, shopStock: r.previousShopStock }`) مع سجلّ المتجر و`Dexie` لتفادي فقدان حقول المنتج.
  - `cancel_invoice`: يعيد الفاتورة السابقة عبر `parseDocument`.
  - `product_update_optimistic`: يسترجع لقطة المنتج عبر `updateProductsDelta`.
  - `customer_payment_optimistic` / `supplier_payment_optimistic` / التعديلات المجمعة للزبائن والمنتجات: تستعيد اللقطات المحفوظة في المتجر و`Dexie`.

---

## 2. مزامنة السحب التفاضلي من الخادم (Server -> Desktop Client)

- **المسارات المرجعية:** `server/routes/syncRoutes.js`, `src/hooks/useRealtimeSync.ts`
- **آلية المؤشر (`Cursor Pagination`):** يستخدم العميل `fetchSyncResourcePages` بمعاملات `(since, last_id, limit=500)` مع حد أقصى `MAX_SYNC_PAGES = 50` لضمان عدم تكرار أو إسقاط السجلات ذات الطوابع المتساوية:
  - `GET /api/sync/products`: المنتجات النشطة + قائمة المحذوفات/المؤرشفات.
  - `GET /api/sync/suppliers`: الموردون النشطون والتحديثات التفاضلية.
  - `GET /api/sync/customers`: الزبائن وأرصدتهم المصححة (`*Cents`).
  - `GET /api/sync/documents`: المستندات (`admin, manager`).
  - `GET /api/sync/ledger`: قيود الدفتر المحاسبي (`admin` فقط).
  - `GET /api/sync/purchase-orders`: طلبات الشراء (`admin, manager`).
  - `GET /api/sync/supplier-invoices`: فواتير الموردين (`admin, manager`).
  - `POST /api/import/suppliers`: الاستيراد الجماعي للموردين وأرصدتهم الافتتاحية (`admin, manager`, `lockDateGuard`, `Idempotency-Key`)؛ يكتب `suppliers` + `documents` (`opening_balance`) + قيود `ledger` متوازنة (`OpeningBalanceEquity` / `AccountsPayable`) ويبث لحظياً `suppliers_delta` / `suppliers_updated` و`documents_delta` / `ledger_delta`.
  - `POST /api/import/products/update-prices`: التحديث الجماعي لأسعار المنتجات الموجودة (`update_prices_only`) أو التحديث مع إضافة الأصناف الجديدة (`upsert_prices_and_new`) (`admin` فقط، `lockDateGuard`، `Idempotency-Key`)؛ لا يمس كميات المخزون أو الدفعات للمنتجات الموجودة، يحدّث `updated_at` لضمان التقاط السعر الجديد عبر `GET /api/sync/products` و`GET /api/mobile/pull`، يختم `BULK_UPDATE_PRODUCT_PRICES` في `audit_log`، ويبث لحظياً `products_delta` / `products_updated` (ويبث `stock_ledger_updated` / `documents_delta` فقط عند إضافة منتجات جديدة برصيد افتتاحي).

---

## 3. أحداث البث اللحظي عبر `Socket.IO`

- **الخادم:** `server/services/realtimeDelta.js`, `server/services/socketService.js`, المسارات التنفيذية في `server/routes/`.
- **المستقبل في الواجهة:** `src/hooks/useRealtimeSync.ts`
- **المصادقة:** `socketService.js` يشترط التوكن؛ وتجاوز وضع الاختبار محصور في `NODE_ENV === 'test' && VITEST`.
- **أبرز القنوات المستمع لها:**
  - المخزون والمنتجات: `products_delta`, `products_updated`, `products_deleted`, `stock_ledger_updated`, `batches_updated`.
  - الزبائن والموردون: `customers_delta`, `customers_deleted`, `customers_updated`, `suppliers_delta`, `suppliers_updated`.
  - المستندات والدفتر والخزينة: `documents_delta`, `documents_updated`, `invoice_cancelled`, `ledger_delta`, `ledger_updated`, `treasury_delta`.
  - المشتريات والورديات والإعدادات: `purchase_orders_updated`, `supplier_invoices_updated`, `shifts_updated`, `settings_updated`.
  - نقطة البيع والأقفال: `suspended_carts_updated`, `parked_sale:created`, `parked_sale:removed`, `remote_lock`.
  - تطبيق الهاتف والأتمتة: `phone_scan_barcode`, `phone_scan_ocr_invoice`, `mobile_counts_updated`, `mobile_po_receipts_updated`, `mobile_transfers_updated`, `mobile_product_edits_updated`, `mobile_orders_updated`, `bulk_categorize_progress`.

---

## 4. مزامنة تطبيق الهاتف (`Mobile V2 Hub-and-Spoke`)

- **الملفات المرجعية:** `server/routes/mobileSyncRoutes.js`, `mobile/src/services/syncService.ts`, `mobile/src/store/catalogStore.ts`
- **المسارات والتدفق:**
  - `POST /api/mobile/register` (`admin`): يولد توكن جهاز يخزن مجزّأً بـ `SHA-256` في `mobile_devices.auth_token_hash` ويُتحقق منه عبر `crypto.timingSafeEqual` مع تسجيل في `audit_logs`.
  - `GET /api/mobile/verify`: تحقق حقيقي من صلاحية الجهاز والتوكن (`x-device-id` + `x-device-token`/`Bearer`).
  - `GET /api/mobile/config`: يعيد إعدادات الميزان والعملة وسياسة المستودع (`scaleWeightPrefixes`, `scalePricePrefixes`, `scaleValidateChecksum`, `priceDivisor`, `wholeDinarsOnly`, `allowStockLookup`, `enableWarehouse`, `allowExpectedStock`) للهاتف.
  - `GET /api/mobile/devices` (`admin, manager`) و`PATCH /api/mobile/devices/:deviceId` (`admin`) و`DELETE /api/mobile/devices/:deviceId` (`admin`): استعراض الأجهزة المقترنة وحظرها أو إلغاء صلاحيتها مع تسجيل في `audit_logs`.
  - `POST /api/mobile/push` و`/api/mobile/sync/push`: يستقبل دفعات جرد واستلامات `PO` وتحويلات وتعديلات أسعار/باركود من الهاتف بحد أقصى `MAX_PUSH_EVENTS_PER_BATCH = 500` لكل طلب مع تحقق مخطط صارم (`validatePushEvent`) وعزل الحدث الفاسد بـ `400`, ويطبقها داخل معاملة في `sync_events` ويصدر إشعارات `mobile_counts_updated` / `mobile_po_receipts_updated` / `mobile_transfers_updated` / `mobile_product_edits_updated`.
  - `GET /api/mobile/purchase-orders` و`GET /api/mobile/batches/expiring`: قراءة أوامر الشراء المفتوحة (بلا أسعار تكلفة) وتنبيهات الصلاحية FEFO حسب الموقع والأيام.
  - `GET/POST /api/mobile/receipts/pending`, `/api/mobile/receipts/:id/{approve,reject}` (`admin, manager`), `GET/POST /api/mobile/transfers/pending`, `/api/mobile/transfers/:id/{approve,reject}` (`admin, manager`), و`GET/POST /api/mobile/product-edits/pending`, `/api/mobile/product-edits/:id/{approve,reject}` (`admin` فقط): طابور اعتماد Maker-Checker ذري مع `lockDateGuard`, `idempotencyKey`, وحراس التضارب وختم `audit_log`.
  - `GET /api/mobile/pull`: سحب تفاضلي للكتالوج بالأسعار الصحيحة (`sellPriceCents`, `wholesalePriceCents`) ومعاملات `(since, last_id, limit)` و`minStock` و`unitType` و`expirySummary` (مع `include_lookup_stock=1` عند تفعيل فحص الرصيد); يحتفظ `catalogStore.ts` بمؤشر الخادم (`syncCursorSince` بصيغة `YYYY-MM-DD HH:mm:ss`) ويتقدم أيضاً إلى `serverTime` عند الحذف فقط مع زر مزامنة كاملة (`fullSync: true`).
  - `POST /api/mobile/live-scan`: تمرير قراءة الباركود الفورية إلى الحدث `phone_scan_barcode`.
  - `POST /api/phone/ocr` (حد `20mb`): تحليل فاتورة المورد وحفظها دائماً في `pending_ocr_drafts` قبل بث `phone_scan_ocr_invoice`، مع `GET /api/phone/ocr-drafts` و`POST /api/phone/ocr-drafts/:id/status` لمنع ضياع الفاتورة عند إغلاق تبويب المشتريات.
  - `POST /api/mobile/counts/bulk-approve` و`POST /api/mobile/counts/:id/approve`: يخضعان معاً لحارس تاريخ الإقفال `lockDateGuard` وفحص تضارب الحركات اللاحقة (`STALE_MOBILE_COUNT`) مع تحديث `shopStock`، `inventory_adjustments`، و`stock_ledger` و`ledger` ذرياً.
  - `POST /api/mobile/counts/:id/reject`: رفض العدّ دون أثر مخزني أو دفتري.

---

## 5. حدود الأصل في `Electron` (`IndexedDB Origin Binding`)

- تخزّن قاعدة المتصفح المحلية `IndexedDB` (`YounesPOS_DB` بما فيها `db.outbox`) مقيدةً بالـ **Origin** (`http://127.0.0.1:3000`).
- في النسخة المحزمة (`electron-main.cjs`), يُثبّت منفذ الخادم الإنتاجي على `3000` (دون انتقال صامت لمنفذ آخر) لمنع ظهور طابور `Outbox` فارغ عند انشغال المنفذ، وتُعرض شاشة تنبيه واضحة للمستخدم في حال تعارض المنفذ.

</div>
