# تقرير تدقيق المزامنات بين الصفحات والخادم ومخطط الإصلاحات المعماري (Sync Blueprint)

> [!IMPORTANT]
> يهدف هذا التدقيق الميداني الدقيق إلى فحص طبقات المزامنة الثلاث في **SuperPOS**:
>
> 1. **طبقة الحفظ المحلي دون اتصال (Offline Storage)**: جداول `Dexie.js (IndexedDB)` ومخزن `Zustand`.
> 2. **طبقة الإرسال المؤجل (Push Sync)**: محرك `Outbox` وطابور `enqueue()` والتعامل مع تضارب المعرفات (`reconcileIds`).
> 3. **طبقة السحب والتحديث اللحظي (Pull & Realtime Sync)**: أحداث `Socket.IO` وبث شاشة الزبون عبر `BroadcastChannel`.

---

## 📊 مصفوفة تدقيق المزامنة الشاملة عبر كافة صفحات ووحدات النظام

| الصفحة / الوحدة                           | جدول Dexie المحلي                                      | آلية الدفع (Push / Mutations)                       | آلية السحب (Pull / Realtime)                     |     حالة المزامنة الحالية     | الثغرة / الخلل المرصود                                                                           |
| :---------------------------------------- | :----------------------------------------------------- | :-------------------------------------------------- | :----------------------------------------------- | :---------------------------: | :----------------------------------------------------------------------------------------------- |
| **نقطة البيع (POS Checkout)**             | `transactions`, `documents`, `ledger`, `heldCarts`     | `enqueue('/api/checkout')` في `useCheckoutSubmit`   | Socket.IO (`documents_updated`)                  |      🟢 **سليمة ومدعمة**      | تدعم استئناف المعاملات وحفظ السلات في Dexie.                                                     |
| **شاشة الزبون (Customer Display)**        | لا يوجد (عابرة)                                        | `BroadcastChannel('pos_cart_channel')`              | `BroadcastChannel.onmessage`                     |     🟢 **ممتازة ولحظية**      | استجابة فائقة (<50ms) وتزامن كامل بين النوافذ.                                                   |
| **المخزون (إضافة/تعديل المنتجات)**        | `products`                                             | `ProductsAPI.create / update` (استدعاء HTTP مباشر!) | Socket.IO (`products_delta`, `products_updated`) |    🔴 **كسر في الأوفلاين**    | فشل الحفظ عند انقطاع الاتصال؛ لا يتم استخدام طابور `enqueue()` رغم توفر دعم `reconcileIds`.      |
| **تسوية المخزون (Stock Adjustment)**      | `products`                                             | `apiFetch('/api/inventory/adjust')` مباشر           | Socket.IO (`products_delta`)                     |    🔴 **كسر في الأوفلاين**    | `StockAdjustmentModal` يفشل تماماً عند انقطاع الشبكة ولا يودع في طابور `outbox`.                 |
| **العملاء والديون (Customers Module)**    | `customers`, `ledger`                                  | `CustomersAPI.create/update` و `CustomersAPI.pay`   | Socket.IO (`customers_updated`)                  | 🔴 **فشل أوفلاين ونقص Dexie** | 1. لا حفظ أوفلاين للعملاء الجدد.<br>2. دالة `setCustomers` في `salesSlice` لا تحفظ في Dexie!     |
| **الموردين وفواتير الشراء (Suppliers)**   | `suppliers`, `purchase_orders`, `supplier_invoices`    | `useSupplierAPI` (استدعاء `fetch` مباشر)            | Socket.IO (`suppliers_updated`)                  |    🔴 **توكن مصادقة معطل**    | استخراج التوكن عبر `localStorage.getItem('token')` بدلاً من `getApiToken()` مما يسبب 401 دائماً. |
| **الخزينة (Treasury - الإيداع والسحب)**   | `documents`, `ledger`                                  | تعديل الذاكرة `Zustand` فقط في `handleDeposit`!     | لا يوجد مزامنة للإيداع اليدوي                    |   🔴 **حرجة: فقدان بيانات**   | إيداعات الصندوق اليدوية تختفي فور تحديث الصفحة (F5) لعدم إرسالها للباك إند أو وضعها في Dexie.    |
| **الأصول الثابتة والقروض والمصاريف**      | `fixedAssets`, `loans`, `expenses`, `expenseTemplates` | `enqueue()` عبر `outbox` في كل النوافذ              | Socket.IO (`treasury_delta`)                     | 🟡 **جيدة مع نقص حفظ Dexie**  | استقبال `treasury_delta` يحدث Zustand فقط ولا يكتب في جداول Dexie المقابلة.                      |
| **التقارير والإحصائيات (Reports)**        | لا يوجد (تقارير لحظية مجمعة)                           | لا يوجد (قراءة فقط)                                 | `refetch()` دوري عبر API                         |   🟢 **طبيعية (Read-Only)**   | تعتمد على جلب تقارير الخادم عند الاتصال.                                                         |
| **الإعدادات والنسخ الاحتياطي (Settings)** | `localStorage` + `SettingsRegistry`                    | `apiFetch('/api/settings')` + `setTimeout` وهمي     | تحميل أولي عند الإقلاع                           |     🟡 **إجراءات وهمية**      | زر النسخ الاحتياطي اليدوي وفحص العتاد لا يتصل بالخدمات الحقيقية.                                 |

---

## 🚨 الثغرات البنيوية الأربعة المكتشفة في منظومة المزامنة

### 1. انفصال شرائح الحالة عن قاعدة بيانات المتصفح (Dexie Slice Disconnect)

- **المشكلة**:
  - في [`src/store/slices/salesSlice.ts`](file:///c:/Users/amine/SuperPOS_shop/src/store/slices/salesSlice.ts#L29-L32): دالة `setCustomers` تحدث المتغير في الذاكرة RAM فقط:
    ```typescript
    setCustomers: async updater => {
      const nextCustomers = typeof updater === 'function' ? updater(get().customers) : updater;
      set({ customers: nextCustomers.map(parseCustomer) });
      // ❌ مفقود: await safeBulkPut(db.customers, nextCustomers);
    };
    ```
  - في [`src/store/slices/inventorySlice.ts`](file:///c:/Users/amine/SuperPOS_shop/src/store/slices/inventorySlice.ts#L42-L45): دالة `setProducts` أيضاً لا تحفظ في `db.products`!
- **الأثر**: إذا حدث انقطاع أو تم تحديث الصفحة قبل تشغيل مزامنة كاملة، تعود بيانات العملاء والمنتجات إلى الحالة السابقة القديمة في Dexie.

---

### 2. تجاوز طابور المزامنة والاتصال المباشر غير الآمن (Outbox Bypass)

- **المشكلة**:
  - في [`src/modules/Inventory/components/ProductForm.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Inventory/components/ProductForm.tsx#L566) و [`StockAdjustmentModal.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Inventory/components/StockAdjustmentModal.tsx#L74) و [`Customers/index.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Sales/Customers/index.tsx#L140):
    يتم استدعاء `apiFetch` أو `ProductsAPI` مباشرة بدون وجود `try/catch` يقوم بتحويل العملية إلى طابور `enqueue()` عند غياب الاتصال.
- **الأثر**: استحالة إضافة منتج جديد، أو تعديل سعر، أو تسوية جرد، أو تسجيل سداد دين زبون عند انقطاع شبكة المحل أو توقف السيرفر، رغم أن نقطة البيع (POS) مصممة لتعمل Offline-First بالكامل!

---

### 3. ثغرة التوكن المعطل في وحدة الموردين (`useSupplierAPI.ts`)

- **المشكلة**:
  - في [`src/modules/Purchases/Suppliers/hooks/useSupplierAPI.ts`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Purchases/Suppliers/hooks/useSupplierAPI.ts#L9):
    ```typescript
    Authorization: `Bearer ${localStorage.getItem('token')}`; // ❌ المفتاح الصحيح هو younes_api_token
    ```
- **الأثر**: كافة عمليات جلب وإضافة وأرشفة الموردين ترسل `Bearer null` وتفشل فوراً برمز `401 Unauthorized`.

---

### 4. أحداث المقبس اللحظي لا تثبت في Dexie (Socket Events RAM-Only)

- **المشكلة**:
  - في [`src/hooks/useRealtimeSync.ts`](file:///c:/Users/amine/SuperPOS_shop/src/hooks/useRealtimeSync.ts#L173-L208):
    عند وصول حدث `treasury_delta` (أصل جديد، سداد قرض، مصروف)، يتم تحديث مصفوفات `Zustand` بالذاكرة فقط دون كتابتها في جداول Dexie المقابلة (`fixedAssets`, `loans`, `expenses`).
- **الأثر**: إذا أغلقت الواجهة بدون اتصال بالإنترنت، ثم فُتحت مجدداً، لن تظهر هذه العمليات لأن `loadBackgroundData()` تقرأ من Dexie الفارغ محلياً.

---

## 🛠️ مخطط الإصلاحات الهندسية الشامل (Remediation Blueprint)

```mermaid
flowchart TD
    subgraph S1["المرحلة 1: تدريع الذاكرة وقواعد Dexie"]
        A1["إضافة safeBulkPut في setCustomers و setProducts"]
        A2["تثبيت أحداث Socket.IO مباشرة في جداول Dexie المقابلة"]
    end

    subgraph S2["المرحلة 2: توحيد المعاملات دون اتصال (Outbox Fallback)"]
        B1["ربط ProductForm بـ enqueue مع معرفات مؤقتة tmp_id"]
        B2["ربط StockAdjustmentModal بـ enqueue(/api/inventory/adjust)"]
        B3["ربط تسديد ديون العملاء QuickPayment بـ enqueue"]
    end

    subgraph S3["المرحلة 3: إنقاذ الخزينة والموردين"]
        C1["ربط handleDeposit في Treasury بـ enqueue و Dexie"]
        C2["تصحيح توكن المصادقة getApiToken() في useSupplierAPI"]
    end

    S1 --> S2 --> S3
```

---

### 📋 خطوات التنفيذ الموصى بها على فروع Git المستقلة:

#### 1. الفرع الأول: `fix/sync-dexie-persistence`

1. تعديل [`src/store/slices/salesSlice.ts`](file:///c:/Users/amine/SuperPOS_shop/src/store/slices/salesSlice.ts) لإضافة `safeBulkPut(db.customers, nextCustomers)`.
2. تعديل [`src/store/slices/inventorySlice.ts`](file:///c:/Users/amine/SuperPOS_shop/src/store/slices/inventorySlice.ts) لإضافة `safeBulkPut(db.products, nextProducts)`.
3. تحديث [`src/hooks/useRealtimeSync.ts`](file:///c:/Users/amine/SuperPOS_shop/src/hooks/useRealtimeSync.ts) لحفظ كل دلتا مقبس في جداول Dexie المعنية فور استلامها.

#### 2. الفرع الثاني: `fix/treasury-and-supplier-sync`

1. ربط عملية الإيداع اليدوي `handleDeposit` في [`src/modules/Treasury/index.tsx`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Treasury/index.tsx) بـ `enqueue({ endpoint: '/api/treasury/transactions', ... })` وحفظها في `db.documents` و `db.ledger`.
2. استبدال `localStorage.getItem('token')` في [`useSupplierAPI.ts`](file:///c:/Users/amine/SuperPOS_shop/src/modules/Purchases/Suppliers/hooks/useSupplierAPI.ts) باستدعاء `getApiToken()`.

#### 3. الفرع الثالث: `feat/offline-first-forms`

1. تزويد `ProductForm.tsx` بآلية العمل دون اتصال: إنشاء معرّف مؤقت `tmp_${uuid()}`، وتحديث المخزون المحلي في Dexie، وإرسال أمر الإنشاء إلى `enqueue()` ليتم دمجه وتحديثه لاحقاً عبر `syncEngine.reconcileIds()`.
2. تزويد `StockAdjustmentModal.tsx` بآلية تحويل التسوية إلى طابور `enqueue()` عند فشل الاتصال المباشر.
3. إنشاء وتجميد التوثيق الرسمي في `PROJECT_REFERENCE/SYNC_MAP.md` لإنهاء حظر المزامنة المسجل في `STATE.json`.
