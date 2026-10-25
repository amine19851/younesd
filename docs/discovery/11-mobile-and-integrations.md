# Mobile & External Integrations Audit (DISCOVERY-1)

## 1. Mobile App Architecture (`mobile/`)

- **Framework:** Expo SDK `~57.0.21` + React Native `0.86.3` + React 19.2.3 [CONFIRMED mobile/package.json:9, 23, 25].
- **Router:** `expo-router ~57.0.20` file-based navigation [CONFIRMED mobile/package.json:17].
- **State Management:** Zustand `^5.0.15` in-memory store.
- **Hardware Peripherals:** `expo-camera ~57.0.4` for barcode scanning.

---

## 2. Networking & Cleartext Traffic Vulnerability

- **Android Cleartext Traffic Block:**
  - In [mobile/app.json](file:///d:/SuperPOS_home/mobile/app.json), the `android` section has **no network security configuration** and does not declare `"usesCleartextTraffic": true`.
  - Android 9 (API level 28) and newer enforces HTTPS by default and unconditionally blocks cleartext HTTP traffic.
  - When the phone attempts to communicate with the desktop server over plain HTTP (`http://192.168.1.X:3000`), the Android operating system aborts the connection with `ERR_CLEARTEXT_NOT_PERMITTED`.

---

## 3. APK Distribution & Build Status

- **Download Endpoint:** [server/index.js:213-217](file:///d:/SuperPOS_home/server/index.js#L213-L217)
  ```javascript
  app.get('/download-app', (req, res) => {
    const apkPath = path.join(__dirname, '..', 'public', 'app.apk');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(apkPath, 'YounesPOS.apk');
  });
  ```
- **Real File Presence:** `public/app.apk` **DOES NOT EXIST** in the repository [MEASURED: `Test-Path public/app.apk` returned `False`].
- **Verdict:** Navigating to `/download-app` crashes or returns an error. No compiled APK is packaged with the desktop installer.

---

## 4. Requirements for Mobile Stock-Count to Function on Shop Wi-Fi

_Exhaustive checklist of what must change (no code modified during this task):_

1. **Android Network Security Configuration:**
   - Configure `mobile/app.json` or Android manifest to allow cleartext HTTP for private LAN IP addresses (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`), or configure HTTPS with self-signed certificate pinning.
2. **API Endpoint Route Alignment:**
   - The mobile client currently requests `POST /api/mobile/sync/push`, but the backend route is mounted at `POST /api/mobile/push` in [server/routes/mobileSyncRoutes.js:28](file:///d:/SuperPOS_home/server/routes/mobileSyncRoutes.js#L28). Align paths to match.
3. **Payload Key Alignment:**
   - Client sends `deviceId`, whereas the server expects `device_id`.
   - Client omits `event_id`, which violates SQLite `NOT NULL` constraint on `mobile_sync_events.event_id`. Provide UUID per event.
4. **Offline Persistence on Phone:**
   - Add `@react-native-async-storage/async-storage` persistence to the mobile Zustand store so counted inventory items survive application restarts or phone sleep.
5. **Server Reconciliation Workflow:**
   - Implement an administrative approval endpoint on the desktop server to review `pending_mobile_counts` and write reconciled stock adjustments to `products.shopStock` and `stock_ledger` via `recordStockLedgerEntry()`.
6. **APK Compilation & Serving:**
   - Build a release APK via EAS or local Gradle and place it at `public/app.apk` so cashiers can download it via QR code on the desktop screen.

---

## 5. Integrations & Auxiliary Routes Status

| Integration Domain | Route File                                                                                      | Purpose                                               | External Dependencies                          | Status                                           |
| :----------------- | :---------------------------------------------------------------------------------------------- | :---------------------------------------------------- | :--------------------------------------------- | :----------------------------------------------- |
| **Phone Scanner**  | [server/routes/phoneRoutes.js](file:///d:/SuperPOS_home/server/routes/phoneRoutes.js)           | Web-based camera barcode scanning from mobile browser | None                                           | **WORKS**                                        |
| **AI / Gemini**    | [server/routes/aiRoutes.js](file:///d:/SuperPOS_home/server/routes/aiRoutes.js)                 | Invoice image OCR, predictive restock, category AI    | Google Gemini API Key, `@google/generative-ai` | **PARTIAL** (Fragile OCR, requires internet)     |
| **Mobile Sync**    | [server/routes/mobileSyncRoutes.js](file:///d:/SuperPOS_home/server/routes/mobileSyncRoutes.js) | Mobile device push/pull event synchronization         | None                                           | **DEAD-END** (Staged in `pending_mobile_counts`) |
| **Cloud Sync**     | [server/routes/syncRoutes.js](file:///d:/SuperPOS_home/server/routes/syncRoutes.js)             | Catalog delta synchronization by timestamp            | None                                           | **PARTIAL** (No conflict resolution)             |
| **Hardware TCP**   | [server/routes/hardwareRoutes.js](file:///d:/SuperPOS_home/server/routes/hardwareRoutes.js)     | Raw TCP socket forwarding to thermal receipt printers | Local LAN thermal printer (Port 9100)          | **WORKS**                                        |
