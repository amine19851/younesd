# Settings Audit (SETTINGS-0 & DISCOVERY-1)

## 1. Complete Inventory of Settings Keys

| Key                   | Type    | Default                                                                                           | UI Write (file:line)                                                                                            | UI Read (file:line)                                                                                                                                                                                                         | Server Read / Enforcement (file:line)                                                                                                                                                    | Persisted?              | Verdict                      |
| :-------------------- | :------ | :------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------- | :--------------------------- |
| `storeName`           | string  | `'سوبرماركت يونس (YOUNES SUPERMARKET)'` [CONFIRMED server/index.js:178]                           | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:32](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L32), [useCheckoutSubmit.ts:303](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L303) | [server/routes/systemRoutes.js:166](file:///d:/SuperPOS_home/server/routes/systemRoutes.js#L166), public key                                                                             | Yes (SQLite `settings`) | WORKS                        |
| `storeAddress`        | string  | `'حي 5 جويلية، باب الزوار، الجزائر'` [CONFIRMED server/index.js:180]                              | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:50](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L50), [useCheckoutSubmit.ts:305](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L305) | [server/routes/systemRoutes.js:166](file:///d:/SuperPOS_home/server/routes/systemRoutes.js#L166), public key                                                                             | Yes (SQLite `settings`) | WORKS                        |
| `storePhone`          | string  | `'0550112233'` [CONFIRMED server/index.js:179]                                                    | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:41](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L41), [useCheckoutSubmit.ts:304](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L304) | [server/routes/systemRoutes.js:166](file:///d:/SuperPOS_home/server/routes/systemRoutes.js#L166), public key                                                                             | Yes (SQLite `settings`) | WORKS                        |
| `storeNif`            | string  | `'198735120045612'` [CONFIRMED server/index.js:181]                                               | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:60](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L60)                                                                                                             | Seeded, stored in `settings`, not enforced in sale [server/services/posService.js:210]                                                                                                   | Yes (SQLite `settings`) | PARTIAL                      |
| `storeRc`             | string  | `'16/00-0987451B12'` [CONFIRMED server/index.js:182]                                              | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:68](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L68)                                                                                                             | Seeded, stored in `settings`, not enforced in sale [server/services/posService.js:210]                                                                                                   | Yes (SQLite `settings`) | PARTIAL                      |
| `storeNis`            | string  | `'0001234567891234'` [CONFIRMED server/index.js:183]                                              | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:76](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L76)                                                                                                             | Seeded, stored in `settings`, not enforced in sale [server/services/posService.js:210]                                                                                                   | Yes (SQLite `settings`) | PARTIAL                      |
| `storeFooter`         | string  | `'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.'` [CONFIRMED server/index.js:184] | [StoreProfileSettings.tsx:10](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L10) | [StoreProfileSettings.tsx:86](file:///d:/SuperPOS_home/src/modules/Settings/pages/StoreProfileSettings.tsx#L86), [useCheckoutSubmit.ts:306](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L306) | Allowlisted [server/services/settingsAllowlist.js:29](file:///d:/SuperPOS_home/server/services/settingsAllowlist.js#L29)                                                                 | Yes (SQLite `settings`) | WORKS                        |
| `invoiceFooter`       | string  | `''` [CONFIRMED settingsAllowlist.js:12]                                                          | None (mapped to `storeFooter`)                                                                                  | [useCheckoutSubmit.ts:306](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L306)                                                                                                                  | Public key [server/services/settingsAllowlist.js:12](file:///d:/SuperPOS_home/server/services/settingsAllowlist.js#L12)                                                                  | Yes (SQLite `settings`) | PARTIAL                      |
| `taxId`               | string  | `''` [CONFIRMED settingsAllowlist.js:9]                                                           | None                                                                                                            | None                                                                                                                                                                                                                        | Public key [server/services/settingsAllowlist.js:9](file:///d:/SuperPOS_home/server/services/settingsAllowlist.js#L9)                                                                    | Yes (SQLite `settings`) | DEAD                         |
| `currency`            | string  | `'DZD'` / `'دج'`                                                                                  | None                                                                                                            | POS displays [CONFIRMED ProductGrid.tsx:87]                                                                                                                                                                                 | Public key [server/services/settingsAllowlist.js:10](file:///d:/SuperPOS_home/server/services/settingsAllowlist.js#L10)                                                                  | Yes (SQLite `settings`) | PARTIAL                      |
| `taxPercent`          | number  | `0` (or `19` in tests)                                                                            | [TaxesSettings.tsx:11](file:///d:/SuperPOS_home/src/modules/Settings/pages/TaxesSettings.tsx#L11)               | [TaxesSettings.tsx:55](file:///d:/SuperPOS_home/src/modules/Settings/pages/TaxesSettings.tsx#L55)                                                                                                                           | None. NOT used in `posService.js`, `cartLogic.js`, or `checkoutLogic.js`                                                                                                                 | Yes (SQLite `settings`) | UI-ONLY                      |
| `creditMarkupPct`     | number  | `5` [CONFIRMED settingsSlice.ts:37]                                                               | None (hardcoded default in slice)                                                                               | [useCartLogic.ts:36](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCartLogic.ts#L36), [useCheckoutSubmit.ts:130](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L130)                  | [posService.js:37](file:///d:/SuperPOS_home/server/services/posService.js#L37), [checkoutLogic.js:22](file:///d:/SuperPOS_home/server/checkoutLogic.js#L22) (uses client payload value!) | Yes (SQLite `settings`) | ENFORCED (untrusted payload) |
| `allowNegativeStock`  | boolean | `true` (frontend) / `false` (backend)                                                             | [ShiftsSettings.tsx:154](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L154)           | [App.tsx:354](file:///d:/SuperPOS_home/src/App.tsx#L354), [ProductGrid.tsx:205](file:///d:/SuperPOS_home/src/modules/Sales/POS/components/ProductGrid.tsx#L205)                                                             | Ignored by live `posService.js:270`; enforced only in `checkout.service.js:27` (tests)                                                                                                   | Yes (SQLite `settings`) | CONFLICT / BROKEN            |
| `requirePinForVoid`   | boolean | `false`                                                                                           | [ShiftsSettings.tsx:120](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L120)           | [ShiftsSettings.tsx:119](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L119)                                                                                                                       | None. Not checked on item delete or cart void.                                                                                                                                           | Yes (SQLite `settings`) | FAKE / UI-ONLY               |
| `enforceShiftBalance` | boolean | `false`                                                                                           | [ShiftsSettings.tsx:137](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L137)           | [ShiftsSettings.tsx:136](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L136)                                                                                                                       | None. Not checked in `shift.service.js` or `closeShift`.                                                                                                                                 | Yes (SQLite `settings`) | FAKE / UI-ONLY               |
| `autoBackupLocal`     | boolean | `false`                                                                                           | [BackupSettings.tsx:65](file:///d:/SuperPOS_home/src/modules/Settings/pages/BackupSettings.tsx#L65)             | [BackupSettings.tsx:64](file:///d:/SuperPOS_home/src/modules/Settings/pages/BackupSettings.tsx#L64)                                                                                                                         | None. Automated backup cron in `server/index.js:19` runs unconditionally on timer.                                                                                                       | Yes (SQLite `settings`) | FAKE / UI-ONLY               |
| `autoSyncCloud`       | boolean | `false`                                                                                           | None                                                                                                            | None                                                                                                                                                                                                                        | None                                                                                                                                                                                     | Yes (SQLite `settings`) | DEAD                         |
| `lockDate`            | string  | `''`                                                                                              | [ShiftsSettings.tsx:102](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L102)           | [ShiftsSettings.tsx:101](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L101), [settingsSlice.ts:52](file:///d:/SuperPOS_home/src/store/slices/settingsSlice.ts#L52)                                | [lockDateGuard.js:5](file:///d:/SuperPOS_home/server/middleware/lockDateGuard.js#L5) (flawed logic: checks `today < lockDate`)                                                           | Yes (SQLite `settings`) | BROKEN LOGIC                 |
| `defaultMinStock`     | number  | `5` (hardcoded in hook)                                                                           | None                                                                                                            | [types.ts:24](file:///d:/SuperPOS_home/src/modules/Settings/types.ts#L24) (type only)                                                                                                                                       | None                                                                                                                                                                                     | Yes (allowlist only)    | DEAD                         |
| `barcodeSound`        | boolean | `true`                                                                                            | None                                                                                                            | [types.ts:25](file:///d:/SuperPOS_home/src/modules/Settings/types.ts#L25) (type only)                                                                                                                                       | None                                                                                                                                                                                     | Yes (allowlist only)    | DEAD                         |
| `autoPrintInvoice`    | boolean | `true` (via `!== false`)                                                                          | [HardwareSettings.tsx:143](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L143)       | [useCheckoutSubmit.ts:309](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L309)                                                                                                                  | None (client-side print trigger)                                                                                                                                                         | Yes (SQLite `settings`) | WORKS                        |
| `autoOpenDrawer`      | boolean | `true` (via `!== false`)                                                                          | [HardwareSettings.tsx:154](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L154)       | [useCheckoutSubmit.ts:327](file:///d:/SuperPOS_home/src/modules/Sales/POS/hooks/useCheckoutSubmit.ts#L327), [escpos.ts:269](file:///d:/SuperPOS_home/src/core/hardware/escpos.ts#L269)                                      | [hardwareRoutes.js:153](file:///d:/SuperPOS_home/server/routes/hardwareRoutes.js#L153)                                                                                                   | Yes (SQLite `settings`) | WORKS                        |
| `printMode`           | string  | `'browser'`                                                                                       | [HardwareSettings.tsx:86](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L86)         | [HardwareSettings.tsx:88](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L88), [printerService.ts:35](file:///d:/SuperPOS_home/src/core/hardware/printerService.ts#L35)                           | None (client routing to browser vs `/api/hardware/print`)                                                                                                                                | Yes (SQLite `settings`) | WORKS                        |
| `printerIp`           | string  | `'192.168.1.100'`                                                                                 | [HardwareSettings.tsx:112](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L112)       | [printerService.ts:56](file:///d:/SuperPOS_home/src/core/hardware/printerService.ts#L56)                                                                                                                                    | Validated on proxy print [hardwareRoutes.js:97](file:///d:/SuperPOS_home/server/routes/hardwareRoutes.js#L97)                                                                            | Yes (SQLite `settings`) | WORKS                        |
| `printerPort`         | number  | `9100`                                                                                            | [HardwareSettings.tsx:128](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L128)       | [printerService.ts:57](file:///d:/SuperPOS_home/src/core/hardware/printerService.ts#L57)                                                                                                                                    | Validated on proxy print [hardwareRoutes.js:97](file:///d:/SuperPOS_home/server/routes/hardwareRoutes.js#L97)                                                                            | Yes (SQLite `settings`) | WORKS                        |
| `paperSize`           | string  | `'80mm'`                                                                                          | [HardwareSettings.tsx:61](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L61)         | [HardwareSettings.tsx:63](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L63), [escpos.ts:259](file:///d:/SuperPOS_home/src/core/hardware/escpos.ts#L259)                                         | None (sets ESC/POS column layout 32 vs 48 cols)                                                                                                                                          | Yes (SQLite `settings`) | WORKS                        |
| `showLogoOnInvoice`   | boolean | `false`                                                                                           | None                                                                                                            | [types.ts:22](file:///d:/SuperPOS_home/src/modules/Settings/types.ts#L22) (type only)                                                                                                                                       | None                                                                                                                                                                                     | Yes (allowlist only)    | DEAD                         |
| `geminiApiKey`        | string  | `''` [CONFIRMED server/index.js:171]                                                              | None (direct API test only)                                                                                     | Redacted in UI; `_secrets.geminiApiKey_set` returned                                                                                                                                                                        | [server/routes/aiRoutes.js:222](file:///d:/SuperPOS_home/server/routes/aiRoutes.js#L222), [systemRoutes.js:223](file:///d:/SuperPOS_home/server/routes/systemRoutes.js#L223)             | Yes (SQLite `settings`) | ENFORCED (Secret)            |
| `geminiModel`         | string  | `'gemini-flash-latest'` [CONFIRMED server/index.js:172]                                           | None                                                                                                            | None                                                                                                                                                                                                                        | [server/routes/aiRoutes.js:241](file:///d:/SuperPOS_home/server/routes/aiRoutes.js#L241)                                                                                                 | Yes (SQLite `settings`) | WORKS                        |
| `geminiTemperature`   | string  | `'0.2'` [CONFIRMED server/index.js:173]                                                           | None                                                                                                            | None                                                                                                                                                                                                                        | Seeded default, allowlisted                                                                                                                                                              | Yes (SQLite `settings`) | PARTIAL                      |
| `geminiPrompt`        | string  | Arabic prompt [CONFIRMED server/index.js:176]                                                     | None                                                                                                            | None                                                                                                                                                                                                                        | Seeded default, allowlisted                                                                                                                                                              | Yes (SQLite `settings`) | PARTIAL                      |

---

## 2. In-Depth Verification of Critical Settings

### 2.1 `allowNegativeStock`: Severe Frontend/Backend Divergence

- **UI Behavior:** [ProductGrid.tsx:85](file:///d:/SuperPOS_home/src/modules/Sales/POS/components/ProductGrid.tsx#L85) and [POS/index.tsx:272](file:///d:/SuperPOS_home/src/modules/Sales/POS/index.tsx#L272) check `allowNegativeStock`. If `true`, out-of-stock items can be clicked and added to the cart.
- **Backend Behavior (`posService.js` vs `checkout.service.js`):**
  - **Live Path:** In [server/services/posService.js:256-277](file:///d:/SuperPOS_home/server/services/posService.js#L256-L277), `evaluateLineStock(prod, qty)` is called unconditionally. If `isOversold` (`after < 0`), it throws `InsufficientStockError({ productId: prod.id, ... })` which aborts checkout with HTTP 400! `posService.js` **never reads** `allowNegativeStock` from DB settings.
  - **Dormant Path:** In [server/services/checkout.service.js:27](file:///d:/SuperPOS_home/server/services/checkout.service.js#L27), `opts.allowNegativeStock` is passed to `repo.decrementStock`. But this service is only invoked in unit tests, never in the production checkout path.
- **Verdict:** **BROKEN / SYSTEM CRASH HAZARD**. Enabling `allowNegativeStock` in UI permits cashiers to ring up out-of-stock items, but the transaction unconditionally fails at checkout on the server.

### 2.2 `taxPercent`: 100% Dead Code

- **UI:** Rendered in [TaxesSettings.tsx:55](file:///d:/SuperPOS_home/src/modules/Settings/pages/TaxesSettings.tsx#L55).
- **Backend:** Allowlisted in [settingsAllowlist.js:11](file:///d:/SuperPOS_home/server/services/settingsAllowlist.js#L11) with comment `"Needed to calculate VAT/taxes on checkout"`.
- **Reality:** No sales formula in `posService.js`, `cartLogic.js`, `cartMath.ts`, or `checkoutLogic.js` reads or applies `taxPercent`. All sales in the system calculate zero VAT.
- **Verdict:** **UI-ONLY / DEAD**.

### 2.3 `creditMarkupPct`: Client Payload Overrides Server Configuration

- **UI:** Default in [settingsSlice.ts:37](file:///d:/SuperPOS_home/src/store/slices/settingsSlice.ts#L37) is 5%.
- **Backend:** In [posService.js:37, 464](file:///d:/SuperPOS_home/server/services/posService.js#L37), `creditMarkupPct` is extracted directly from `req.body.creditMarkupPct`. It **does not query** the SQLite `settings` table to verify or enforce the store's configured markup percentage. Any modified client payload sending `creditMarkupPct: 0` circumvents the credit markup completely.
- **Verdict:** **ENFORCED ON CLIENT-SUPPLIED VALUE (SECURITY RISK)**.

### 2.4 `lockDate`: Inverted Comparison Logic

- **Implementation:** [server/middleware/lockDateGuard.js:16](file:///d:/SuperPOS_home/server/middleware/lockDateGuard.js#L16) states:
  ```javascript
  if (today < lockDate) {
    return res.status(403).json({ error: 'النظام مقفل حتى تاريخ...' });
  }
  ```
- **Flaw 1 (Inverted Semantics):** An accounting lock date is meant to prevent mutating _past periods_ (`docDate <= lockDate`). Here, the code checks if the _current wall-clock date_ is _before_ `lockDate`. If `lockDate` is set to a past date (e.g. `2025-12-31`), `today < lockDate` is `false`, allowing past records to be edited freely. If set to a future date, it locks the entire store from selling today!
- **Flaw 2 (Limited Coverage):** Only mounted on [posRoutes.js:147, 270, 698](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L147) (`/sale`, `/returns`, `/cancel-order`). Completely unmounted on `/purchase`, `/inventory/adjust`, and `/treasury/*`.
- **Flaw 3 (Fail-Open):** Line 26 has `catch (err) { next(); }`, failing open on any error.
- **Verdict:** **BROKEN LOGIC**.

### 2.5 `requirePinForVoid` & `enforceShiftBalance`

- Rendered as toggles in [ShiftsSettings.tsx:119, 136](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L119).
- Saved to `settings` table via allowlist.
- Grep across entire codebase confirms **zero reads** in POS voiding actions, cart clearing, or shift reconciliation.
- **Verdict:** **FAKE / UI-ONLY**.

### 2.6 `autoBackupLocal`

- Rendered in [BackupSettings.tsx:64](file:///d:/SuperPOS_home/src/modules/Settings/pages/BackupSettings.tsx#L64).
- The actual automated backup is scheduled independently via `startBackupSchedule()` in [server/index.js:19](file:///d:/SuperPOS_home/server/index.js#L19) and runs every 6 hours unconditionally. It never reads `autoBackupLocal`.
- **Verdict:** **FAKE / UI-ONLY**.

---

## 3. Fake Controls & Mock Logic in UI (`src/`)

1. **Fake Manual Backup:** [BackupSettings.tsx:16-27](file:///d:/SuperPOS_home/src/modules/Settings/pages/BackupSettings.tsx#L16-L27)
   ```typescript
   // Fake delay for UI until API is connected
   await new Promise(res => setTimeout(res, 2000));
   toast.success('تم أخذ نسخة احتياطية محلية بنجاح!');
   ```
   No network request is sent; no backup is created.
2. **Static "Sync Enabled" Badge:** [BackupSettings.tsx:38-41](file:///d:/SuperPOS_home/src/modules/Settings/pages/BackupSettings.tsx#L38-L41)
   Hardcoded green badge with pulsing animation: `<div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /> المزامنة مفعلة`. Displays as active even when offline or disconnected.
3. **Fake Hardware Test Buttons:** [HardwareSettings.tsx:18-41](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L18-L41)
   - `handleTestPrint`: `setTimeout` 1000ms $\rightarrow$ toast success.
   - `handleTestDrawer`: `setTimeout` 1000ms $\rightarrow$ toast success.
   - `handleTestConn`: `setTimeout` 1000ms $\rightarrow$ toast success.
     None of these call the actual working backend endpoints `/api/hardware/print`, `/api/hardware/open-drawer`, or `/api/hardware/test-connection`.
4. **Dead Domain-Scoped Settings:** [server/services/settingsAllowlist.js:49-55](file:///d:/SuperPOS_home/server/services/settingsAllowlist.js#L49-L55)
   `DOMAIN_ALLOWLIST` is empty in production (`if (isTestEnvironment())`). Calling `SettingsRegistry.getDomain()` or `SettingsRegistry.saveDomain()` in production returns HTTP 404.

---

## 4. String vs Boolean Storage Flaw

- **Write Path:** [server/routes/systemRoutes.js:202](file:///d:/SuperPOS_home/server/routes/systemRoutes.js#L202) executes:
  `updateStmt.run(key, typeof value === 'string' ? value : JSON.stringify(value));`
  Booleans are stored as text `"false"` or `"true"` in SQLite.
- **Read Path:** [server/routes/systemRoutes.js:162](file:///d:/SuperPOS_home/server/routes/systemRoutes.js#L162) returns raw table values: `safe[r.key] = r.value;`.
- **Frontend Bug:** In JavaScript, `Boolean("false") === true` and `!!"false" === true`.
  In [HardwareSettings.tsx:142](file:///d:/SuperPOS_home/src/modules/Settings/pages/HardwareSettings.tsx#L142) (`checked={!!settings.autoPrintInvoice}`) and [ShiftsSettings.tsx:153](file:///d:/SuperPOS_home/src/modules/Settings/pages/ShiftsSettings.tsx#L153) (`checked={!!settings.allowNegativeStock}`), a saved `"false"` evaluates to checked/true on the UI.

---

## 5. Hardcoded Values That Must Become Settings

| Domain        | Parameter                       | Hardcoded Value                    | Location                                                                                                                                                                                   | Impact                                     |
| :------------ | :------------------------------ | :--------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------- |
| **Auth**      | Session Max Age (TTL)           | 12 hours (`12 * 60 * 60 * 1000`)   | [session.service.js:3](file:///d:/SuperPOS_home/server/services/session.service.js#L3)                                                                                                     | Fixed 12h shift lifetime                   |
| **Auth**      | Idle Timeout                    | 20 minutes (`20 * 60 * 1000`)      | [session.service.js:4](file:///d:/SuperPOS_home/server/services/session.service.js#L4)                                                                                                     | Forces re-login after 20m inactivity       |
| **Security**  | User Login Lockout Threshold    | 5 failed attempts                  | [loginThrottle.js:2](file:///d:/SuperPOS_home/server/services/loginThrottle.js#L2)                                                                                                         | Cannot be tuned by store owner             |
| **Security**  | User Base Lockout Duration      | 30 seconds (`30000`)               | [loginThrottle.js:3](file:///d:/SuperPOS_home/server/services/loginThrottle.js#L3)                                                                                                         | Hardcoded exponential base                 |
| **Security**  | IP Rate Limit Window / Lock     | 10 min window / 15 min lock        | [loginThrottle.js:7-8](file:///d:/SuperPOS_home/server/services/loginThrottle.js#L7)                                                                                                       | Hardcoded LAN throttle                     |
| **Security**  | PIN Length                      | Min 6, Max 12 digits               | [pinPolicy.js:1-2](file:///d:/SuperPOS_home/server/services/pinPolicy.js#L1)                                                                                                               | Hardcoded complexity rules                 |
| **Sales**     | Return Eligibility Window       | Exactly 24 hours (`oneDayMs`)      | [posRoutes.js:314-315](file:///d:/SuperPOS_home/server/routes/posRoutes.js#L314)                                                                                                           | Rejects returns after 24 hours strictly    |
| **Sales**     | Settlement Rounding Step        | 500 cents (5 DA)                   | [settlementRounding.js:31](file:///d:/SuperPOS_home/server/settlementRounding.js#L31)                                                                                                      | Scale item rounding fixed to 5 DA          |
| **Inventory** | Expiry Alert Warning / Critical | 90 days warning / 30 days critical | [useInventory.ts:332-333](file:///d:/SuperPOS_home/src/modules/Inventory/hooks/useInventory.ts#L332), [productRoutes.js:396](file:///d:/SuperPOS_home/server/routes/productRoutes.js#L396) | Default 30-day cutoff cannot be configured |
| **Inventory** | Low Stock Alert Threshold       | 5 units default                    | [useInventory.ts:285](file:///d:/SuperPOS_home/src/modules/Inventory/hooks/useInventory.ts#L285)                                                                                           | Used when product `minStock` is null       |

---

## 6. Proposed Unified Settings Schema

```typescript
export interface SystemSettingsSchema {
  // Store Identity (Public, Receipt Header/Footer)
  storeName: { type: 'string'; default: 'YOUNES POS'; ownerOnly: true; serverEnforced: true };
  storeAddress: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: true };
  storePhone: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: true };
  storeNif: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: false };
  storeRc: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: false };
  storeNis: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: false };
  storeNia: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: false };
  receiptFooter: {
    type: 'string';
    default: 'شكراً لزيارتكم';
    ownerOnly: true;
    serverEnforced: true;
  };

  // Financial & Pricing Policy
  currencySymbol: { type: 'string'; default: 'دج'; ownerOnly: true; serverEnforced: false };
  creditMarkupPct: {
    type: 'number';
    default: 5;
    min: 0;
    max: 100;
    ownerOnly: true;
    serverEnforced: true;
  };
  allowNegativeStock: { type: 'boolean'; default: false; ownerOnly: true; serverEnforced: true };
  lockDate: { type: 'string'; default: ''; ownerOnly: true; serverEnforced: true }; // Format: YYYY-MM-DD
  returnWindowHours: {
    type: 'number';
    default: 24;
    min: 1;
    max: 720;
    ownerOnly: true;
    serverEnforced: true;
  };
  settlementStepCents: {
    type: 'number';
    default: 500;
    min: 100;
    max: 1000;
    ownerOnly: true;
    serverEnforced: true;
  };

  // Security & Shift Governance
  sessionTtlHours: {
    type: 'number';
    default: 12;
    min: 1;
    max: 24;
    ownerOnly: true;
    serverEnforced: true;
  };
  idleTimeoutMinutes: {
    type: 'number';
    default: 20;
    min: 5;
    max: 120;
    ownerOnly: true;
    serverEnforced: true;
  };
  maxFailedLogins: {
    type: 'number';
    default: 5;
    min: 3;
    max: 10;
    ownerOnly: true;
    serverEnforced: true;
  };
  requirePinForVoid: { type: 'boolean'; default: true; ownerOnly: true; serverEnforced: true };
  enforceShiftBalance: { type: 'boolean'; default: false; ownerOnly: true; serverEnforced: true };

  // Hardware & Station Peripherals
  printMode: {
    type: 'enum';
    options: ['browser', 'escpos_network', 'escpos_usb'];
    default: 'browser';
    ownerOnly: false;
    serverEnforced: false;
  };
  printerIp: { type: 'string'; default: '192.168.1.100'; ownerOnly: false; serverEnforced: true };
  printerPort: {
    type: 'number';
    default: 9100;
    min: 1;
    max: 65535;
    ownerOnly: false;
    serverEnforced: true;
  };
  paperSize: {
    type: 'enum';
    options: ['58mm', '80mm'];
    default: '80mm';
    ownerOnly: false;
    serverEnforced: false;
  };
  autoPrintInvoice: { type: 'boolean'; default: true; ownerOnly: false; serverEnforced: false };
  autoOpenDrawer: { type: 'boolean'; default: true; ownerOnly: false; serverEnforced: false };

  // Inventory & Alerts
  defaultMinStock: {
    type: 'number';
    default: 5;
    min: 0;
    max: 1000;
    ownerOnly: true;
    serverEnforced: true;
  };
  nearExpiryWarningDays: {
    type: 'number';
    default: 90;
    min: 7;
    max: 365;
    ownerOnly: true;
    serverEnforced: true;
  };
  nearExpiryCriticalDays: {
    type: 'number';
    default: 30;
    min: 1;
    max: 90;
    ownerOnly: true;
    serverEnforced: true;
  };
}
```
