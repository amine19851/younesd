const express = require('express');
const router = express.Router();
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { getDownloadableApkMeta } = require('../utils/apkDownload');
const { getServerFingerprint } = require('../services/mobileDeviceService');
const dbModule = require('../db');
const { db } = dbModule;
const { isStockLedgerError } = require('../errors/stockLedgerErrors');
const { toCents, addCents, mulCents } = require('../money');
const {
  recordInventoryVarianceDocAndLedger,
  hasTable,
} = require('../services/inventoryAdjustmentLedger');
const { reconcileBatchesAfterStockChange } = require('../services/costingService');
const { syncProductExpiryBatchesMirror } = require('../services/fefoService');
const { requireRole } = require('../middleware/auth');
const { lockDateGuard } = require('../middleware/lockDateGuard');
const { emitDocumentsDelta, emitLedgerDelta } = require('../services/realtimeDelta');
const { calculateEan13Checksum } = require('../utils/scaleBarcode');
const { appendFromActor } = require('../services/auditLog.service');
const { sendInternalError } = require('../utils/sendInternalError');
const { getNowAlgiersStamp } = require('../utils/time');

const {
  createBackup,
  logError,
  getBackupStatus,
  syncBackupSchedule,
  waitForOffsiteIdle,
} = require('../services/backupService');
const {
  getAiUsage,
  getGeminiApiKey,
  getGeminiModelName,
  invalidateAiCache,
  resolveActiveGeminiModel,
  runInteractionWithTimeout,
} = require('../services/aiService');
const { computeDisplayPairToken } = require('../services/socketService');
const {
  VALID_NEGATIVE_STOCK_MODES,
  MAX_NEGATIVE_STOCK_CAP,
  getNegativeStockPolicy,
} = require('../services/negativeStockPolicyService');
const { backupsDir, dbDir } = require('../config/paths');
const { readRecentServerErrors } = require('../utils/errorLogger');
const {
  GOLIVE_AUTO_LOCK_OVERRIDE_PHRASE,
  getGoLiveResetStatus,
  verifyAdminResetPin,
  lockGoLiveReset,
  unlockAutoGoLiveResetTemporarily,
} = require('../services/goLiveResetService');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

const fs = require('fs');
const path = require('path');

// 🚀 فحص التشخيص (Layer 3)
router.get('/diagnostics', requireRole('admin'), (req, res) => {
  try {
    let lastBackupFile = null;
    let backupCount = 0;
    try {
      if (fs.existsSync(backupsDir)) {
        const files = fs
          .readdirSync(backupsDir)
          .filter(
            f =>
              (f.startsWith('backup-') && f.endsWith('.sqlite')) ||
              (f.startsWith('superpos-') && f.endsWith('.db'))
          );
        backupCount = files.length;
        if (files.length > 0) {
          files.sort(
            (a, b) =>
              fs.statSync(path.join(backupsDir, b)).mtimeMs -
              fs.statSync(path.join(backupsDir, a)).mtimeMs
          );
          lastBackupFile = files[0];
        }
      }
    } catch {
      /* ignored */
    }

    let unguardedRoutes = [];
    let unguardedGetRoutes = [];
    try {
      const { getUnguardedRoutes, getUnguardedGetRoutes } = require('../services/routeGuardAudit');
      if (req.app && (req.app.router || req.app._router)) {
        const appRouter = req.app.router || req.app._router;
        unguardedRoutes = getUnguardedRoutes(appRouter);
        unguardedGetRoutes = getUnguardedGetRoutes(appRouter);
      }
    } catch (e) {
      if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
        console.error('Audit error:', e);
      }
    }

    let userCount = 0;
    try {
      userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    } catch {
      /* ignore */
    }
    const integrity = db.pragma('integrity_check', { simple: true });
    const journal_mode = db.pragma('journal_mode', { simple: true });

    res.json({
      db: { integrity, journal_mode, userCount },
      env: {
        JWT_SECRET_set: !!process.env.JWT_SECRET,
        GEMINI_API_KEY_set: !!process.env.GEMINI_API_KEY,
        NODE_ENV: process.env.NODE_ENV || 'undefined',
      },
      security: {
        mutatingRoutesWithoutRoleGuard: { count: unguardedRoutes.length, routes: unguardedRoutes },
        getRoutesWithoutRoleGuard: { count: unguardedGetRoutes.length, routes: unguardedGetRoutes },
      },
      backups: { lastBackupFile, count: backupCount },
      uptimeSeconds: process.uptime(),
    });
  } catch (error) {
    sendInternalError(res, error, 'GET /diagnostics');
  }
});

// 🚀 فحص نبضات القلب للتأكد من الاتصال
router.get('/heartbeat', (req, res) => {
  res.json({ success: true, status: 'alive' });
});

function classifyPrivateIpv4Priority(ip) {
  if (typeof ip !== 'string') return 99;
  if (ip.startsWith('192.168.')) return 1;
  if (ip.startsWith('10.')) return 2;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 3;
  return 4;
}

function collectLanIpCandidates(interfacesInput = os.networkInterfaces()) {
  const interfaces = interfacesInput || {};
  const isVirtual = name => {
    const low = String(name || '').toLowerCase();
    return (
      low.includes('vethernet') ||
      low.includes('virtual') ||
      low.includes('wsl') ||
      low.includes('vmware') ||
      low.includes('hyper-v') ||
      low.includes('docker') ||
      low.includes('tailscale') ||
      low.includes('zerotier')
    );
  };
  const physical = [];
  const virtual = [];
  const seen = new Set();

  for (const name of Object.keys(interfaces)) {
    const entries = Array.isArray(interfaces[name]) ? interfaces[name] : [];
    const targetList = isVirtual(name) ? virtual : physical;
    for (const net of entries) {
      if (
        net &&
        (net.family === 'IPv4' || net.family === 4) &&
        net.address &&
        net.address !== '127.0.0.1' &&
        !net.internal &&
        !seen.has(net.address)
      ) {
        seen.add(net.address);
        targetList.push({ ip: net.address, priority: classifyPrivateIpv4Priority(net.address) });
      }
    }
  }

  physical.sort((a, b) => a.priority - b.priority);
  virtual.sort((a, b) => a.priority - b.priority);

  const ordered =
    physical.length > 0 ? [...physical, ...virtual].map(x => x.ip) : virtual.map(x => x.ip);
  return ordered;
}

function probeLocalTcpPort(host, port, timeoutMs = 350) {
  return new Promise(resolve => {
    if (!host || host === 'localhost' || host === '127.0.0.1' || !Number.isFinite(port)) {
      return resolve(null);
    }
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      const socket = net.createConnection({ host, port });
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => {
        socket.destroy();
        finish(true);
      });
      socket.once('timeout', () => {
        socket.destroy();
        finish(false);
      });
      socket.once('error', () => {
        socket.destroy();
        finish(false);
      });
    } catch {
      finish(false);
    }
  });
}

function getNetworkInfoPayload(terminalId = 'term_1') {
  let allowLan = false;
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'allowLan'").get();
    allowLan = row?.value === 'true' || row?.value === '1';
  } catch {
    /* ignore */
  }
  const candidates = collectLanIpCandidates();
  const port = Number(process.env.PORT || 3000);
  const boundHost = process.env.HOST || '0.0.0.0';
  const apkMetaRaw = getDownloadableApkMeta();
  const apkAvailable = Boolean(apkMetaRaw.available);
  const apkMeta = apkAvailable
    ? { sizeBytes: apkMetaRaw.sizeBytes, updatedAt: apkMetaRaw.updatedAt }
    : null;
  const firewallHint =
    process.platform === 'win32' && boundHost !== '127.0.0.1'
      ? `إذا تعذّر اتصال الهاتف رغم تفعيل Wi-Fi، تأكد أن شبكة Windows مضبوطة كشبكة خاصة (Private) وأن جدار الحماية يسمح بالمنفذ ${port}.`
      : null;
  return {
    ip: candidates[0] || 'localhost',
    candidates,
    port,
    boundHost,
    allowLan,
    apkAvailable,
    apkMeta,
    serverFingerprint: getServerFingerprint(),
    firewallHint,
    displayPairToken: computeDisplayPairToken(terminalId),
  };
}

// 🚀 جلب الآي بي الفعلي للحاسوب لإنشاء QR صحيح
router.get('/ip', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  const terminalId = typeof req.query?.terminalId === 'string' ? req.query.terminalId : 'term_1';
  res.json(getNetworkInfoPayload(terminalId));
});

// 🚀 جلب رابط النفق (Tunnel) إن وُجد (لمنع خطأ 404 في الكلاينت)
router.get('/tunnel', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  res.json({ url: null });
});

// 🚀 مسار جديد لأخذ نسخة احتياطية يدوياً من الواجهة
router.post('/backup', requireRole('admin'), async (req, res) => {
  try {
    const file = await createBackup(true); // Is manual
    res.json({ success: true, message: `Backup created successfully in ${backupsDir}`, file });
  } catch (error) {
    logError('ManualBackup', error);
    sendInternalError(res, error, 'POST /backup', {
      includeSuccessFalse: true,
      includeMessage: true,
    });
  }
});

router.get('/settings/ai-usage', requireRole('admin', 'manager'), (req, res) => {
  try {
    const usage = getAiUsage();
    res.json({
      success: true,
      count: usage.count,
      limit: usage.limit,
      date: usage.date,
      tokensUsed: usage.tokensUsed ?? 0,
    });
  } catch {
    res.json({ success: false, count: 0, limit: 1500, tokensUsed: 0 });
  }
});

const { isSecretSettingKey } = require('../services/settingsSecrets');
const { logAudit } = require('../services/auditService');
const {
  PUBLIC_SETTING_KEYS,
  SETTINGS_KEY_ALLOWLIST,
  DOMAIN_ALLOWLIST,
} = require('../services/settingsAllowlist');
const {
  mergeProducts,
  consolidateSafeDuplicateGroups,
  isCorruptUrlBarcode,
  isShortSerialBarcode,
  normalizeProductDedupKey,
  MergeError,
} = require('../services/productMergeService');

// 1. Get all settings
router.get('/settings', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  try {
    const role = typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name;
    const isAdminOrManager = role === 'admin' || role === 'manager';
    const rows = db.prepare('SELECT key, value FROM settings').all();

    const safe = {};
    const secretsStatus = {};

    for (const r of rows) {
      if (isAdminOrManager) {
        if (isSecretSettingKey(r.key)) {
          secretsStatus[`${r.key}_set`] = !!(r.value && String(r.value).trim());
        } else {
          safe[r.key] = r.value;
        }
      } else {
        // Non-privileged user: only allow PUBLIC_SETTING_KEYS
        if (PUBLIC_SETTING_KEYS.has(r.key)) {
          safe[r.key] = r.value;
        }
      }
    }

    if (isAdminOrManager) {
      secretsStatus.geminiApiKey_env_set = !!(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()
      );
    }

    // Non-privileged users do not get the _secrets map at all
    const settingsPayload = isAdminOrManager ? { ...safe, _secrets: secretsStatus } : { ...safe };

    res.json({ success: true, settings: settingsPayload });
  } catch (error) {
    sendInternalError(res, error, 'GET /settings', { includeSuccessFalse: true });
  }
});

const BOOLEAN_POLICY_KEYS = new Set([
  'requirePinForVoid',
  'enforceShiftBalance',
  'enforceOpenShift',
  'allowNegativeStock',
  'negativeStockBlockFefo',
  'requirePinForNegativeStock',
  'mobileAllowExpectedStock',
  'enableWarehouse',
  'mobileAllowStockLookup',
]);

function isValidQuickReturnMaxCashDzd(value) {
  if (typeof value === 'boolean' || value === '' || value === null || value === undefined) {
    return false;
  }
  const maxCash = Number(value);
  return Number.isInteger(maxCash) && (maxCash === -1 || (maxCash >= 0 && maxCash <= 50000));
}

// 2. Update settings
router.post('/settings', requireRole('admin', 'owner'), (req, res) => {
  const settingsToUpdate = req.body;
  try {
    const ignoredKeys = [];
    for (const [key, value] of Object.entries(settingsToUpdate || {})) {
      if (key === 'returnWindowHours') {
        const hours = Number(value);
        if (!Number.isInteger(hours) || hours < 1 || hours > 8760) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_RETURN_WINDOW',
            error: 'نافذة سماح المرتجعات يجب أن تكون عدداً صحيحاً بين 1 و 8760 ساعة',
          });
        }
      }
      if (key === 'quickReturnMaxCashDzd') {
        if (!isValidQuickReturnMaxCashDzd(value)) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_SETTING_VALUE',
            error: 'الحد الأقصى للمرتجع النقدي السريع غير صالح',
          });
        }
      }
      if (key === 'negativeStockMode') {
        if (typeof value !== 'string' || !VALID_NEGATIVE_STOCK_MODES.has(value.trim())) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_NEGATIVE_STOCK_MODE',
            error: 'وضع سياسة البيع بالسالب غير صالح؛ القيم المسموحة: off, per_product, global',
          });
        }
      }
      if (key === 'negativeStockMaxCap') {
        if (typeof value === 'boolean') {
          return res.status(400).json({
            success: false,
            code: 'INVALID_NEGATIVE_STOCK_CAP',
            error: 'الحد الأقصى للبيع بالسالب يجب أن يكون رقماً غير سالب لا يتجاوز 1000000',
          });
        }
        const rawCap = value === '' || value === null || value === undefined ? 0 : Number(value);
        if (!Number.isFinite(rawCap) || rawCap < 0 || rawCap > MAX_NEGATIVE_STOCK_CAP) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_NEGATIVE_STOCK_CAP',
            error: 'الحد الأقصى للبيع بالسالب يجب أن يكون رقماً غير سالب لا يتجاوز 1000000',
          });
        }
      }
      if (key === 'offsiteEncryptionPassword') {
        const trimmedPass = value === null || value === undefined ? '' : String(value).trim();
        if (trimmedPass.length > 0 && trimmedPass.length < 8) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_BACKUP_PASSPHRASE',
            error: 'كلمة مرور تشفير النسخ الاحتياطي يجب أن لا تقل عن 8 أحرف',
          });
        }
      }
      if (key === 'allowLan') {
        const enablingLan = value === true || value === 'true' || value === 1 || value === '1';
        if (enablingLan) {
          const pendingSetup = db
            .prepare(
              `SELECT 1 FROM users u
               JOIN roles r ON r.id = u.role_id
               WHERE u.is_active = 1
                 AND u.must_change_credentials = 1
                 AND r.name IN ('admin', 'owner')
               LIMIT 1`
            )
            .get();
          if (pendingSetup) {
            return res.status(403).json({
              success: false,
              code: 'INITIAL_CREDENTIALS_MUST_BE_CHANGED',
              error: 'يجب تغيير الرمز السري المبدئي للحساب الإداري قبل تفعيل الشبكة المحلية (LAN)',
            });
          }
        }
      }
      if (key === 'geminiTemperature') {
        const temp = Number(value);
        if (typeof value === 'boolean' || !Number.isFinite(temp) || temp < 0 || temp > 1) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_GEMINI_TEMPERATURE',
            error: 'درجة حرارة النموذج يجب أن تكون رقماً بين 0.0 و 1.0',
          });
        }
      }
      if (key === 'geminiPrompt') {
        const strPrompt = value === null || value === undefined ? '' : String(value);
        if (strPrompt.length > 2000) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_GEMINI_PROMPT',
            error: 'التعليمات المخصصة للذكاء الاصطناعي لا يمكن أن تتجاوز 2000 حرف',
          });
        }
      }
      if (key === 'lockDate') {
        const str = value === null || value === undefined ? '' : String(value).trim();
        if (str !== '') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
            return res.status(400).json({
              success: false,
              code: 'INVALID_LOCK_DATE',
              error: 'صيغة تاريخ الإقفال غير صالحة، يجب أن تكون YYYY-MM-DD',
            });
          }
          const [y, m, d] = str.split('-').map(Number);
          const checkDate = new Date(Date.UTC(y, m - 1, d));
          if (
            checkDate.getUTCFullYear() !== y ||
            checkDate.getUTCMonth() + 1 !== m ||
            checkDate.getUTCDate() !== d
          ) {
            return res.status(400).json({
              success: false,
              code: 'INVALID_LOCK_DATE',
              error: 'تاريخ الإقفال غير صحيح',
            });
          }
        }
      }
    }

    const updateStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    const derivedBroadcast = {};
    db.transaction(() => {
      for (const [key, value] of Object.entries(settingsToUpdate)) {
        if (key === '_secrets') continue;

        if (!SETTINGS_KEY_ALLOWLIST.has(key)) {
          ignoredKeys.push(key);
          continue;
        }

        if (isSecretSettingKey(key)) {
          const strVal = String(value || '').trim();
          if (!strVal) continue;
        }

        const AUDITED_SETTING_ACTIONS = {
          lockDate: 'UPDATE_LOCK_DATE_SETTING',
          creditMarkupPct: 'UPDATE_CREDIT_MARKUP_SETTING',
          geminiApiKey: 'UPDATE_GEMINI_API_KEY',
          allowLan: 'UPDATE_SECURITY_POLICY_SETTING',
          requirePinForVoid: 'UPDATE_SECURITY_POLICY_SETTING',
          enforceOpenShift: 'UPDATE_SECURITY_POLICY_SETTING',
          enforceShiftBalance: 'UPDATE_SECURITY_POLICY_SETTING',
          returnWindowHours: 'UPDATE_SECURITY_POLICY_SETTING',
          quickReturnMaxCashDzd: 'UPDATE_SECURITY_POLICY_SETTING',
          allowNegativeStock: 'UPDATE_NEGATIVE_STOCK_POLICY',
          negativeStockMode: 'UPDATE_NEGATIVE_STOCK_POLICY',
          negativeStockMaxCap: 'UPDATE_NEGATIVE_STOCK_POLICY',
          negativeStockBlockFefo: 'UPDATE_NEGATIVE_STOCK_POLICY',
          requirePinForNegativeStock: 'UPDATE_NEGATIVE_STOCK_POLICY',
          mobileAllowExpectedStock: 'MOBILE_EXPECTED_STOCK_SETTING_CHANGED',
          enableWarehouse: 'WAREHOUSE_POLICY_CHANGED',
          mobileAllowStockLookup: 'MOBILE_STOCK_LOOKUP_SETTING_CHANGED',
        };
        if (Object.prototype.hasOwnProperty.call(AUDITED_SETTING_ACTIONS, key)) {
          const oldRow = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
          const isSecret = isSecretSettingKey(key);
          const oldVal = isSecret
            ? oldRow?.value
              ? '[REDACTED]'
              : null
            : oldRow
              ? oldRow.value
              : null;
          const loggedNewVal = isSecret ? '[REDACTED]' : value;
          const actor =
            req.user?.username ||
            (typeof req.user?.id === 'string' || typeof req.user?.id === 'number'
              ? `user_${req.user.id}`
              : 'admin');
          logAudit(
            actor,
            AUDITED_SETTING_ACTIONS[key],
            'setting',
            key,
            {
              field: key,
              oldValue: oldVal,
              newValue: loggedNewVal,
              timestamp: getNowAlgiersStamp(true),
            },
            req.ip
          );

          appendFromActor(db, {
            actor,
            action: AUDITED_SETTING_ACTIONS[key],
            entityType: 'setting',
            entityId: key,
            ip: req.ip,
            details: {
              field: key,
              oldValue: oldVal,
              newValue: loggedNewVal,
            },
          });
        }

        let storedValue;
        if (key === 'lockDate') {
          storedValue = value === null || value === undefined ? '' : String(value).trim();
        } else if (key === 'negativeStockMode') {
          storedValue = String(value).trim();
        } else if (key === 'negativeStockMaxCap') {
          const rawCap = value === '' || value === null || value === undefined ? 0 : Number(value);
          storedValue = String(rawCap);
        } else if (BOOLEAN_POLICY_KEYS.has(key)) {
          const isTrue = value === true || value === 'true' || value === 1 || value === '1';
          storedValue = isTrue ? 'true' : 'false';
        } else {
          storedValue = typeof value === 'string' ? value : JSON.stringify(value);
        }
        updateStmt.run(key, storedValue);
      }

      if (
        settingsToUpdate &&
        Object.prototype.hasOwnProperty.call(settingsToUpdate, 'negativeStockMode')
      ) {
        const normMode = String(settingsToUpdate.negativeStockMode).trim();
        const derivedAllow = normMode !== 'off' ? 'true' : 'false';
        updateStmt.run('allowNegativeStock', derivedAllow);
        derivedBroadcast.negativeStockMode = normMode;
        derivedBroadcast.allowNegativeStock = derivedAllow;
      } else if (
        settingsToUpdate &&
        Object.prototype.hasOwnProperty.call(settingsToUpdate, 'allowNegativeStock')
      ) {
        const rawAllow = settingsToUpdate.allowNegativeStock;
        const isTrue =
          rawAllow === true || rawAllow === 'true' || rawAllow === 1 || rawAllow === '1';
        const derivedMode = isTrue ? 'global' : 'off';
        const derivedAllow = isTrue ? 'true' : 'false';
        updateStmt.run('negativeStockMode', derivedMode);
        derivedBroadcast.allowNegativeStock = derivedAllow;
        derivedBroadcast.negativeStockMode = derivedMode;
      }
    })();
    const responsePayload = { success: true, message: 'Settings saved successfully' };
    if (
      settingsToUpdate &&
      Object.prototype.hasOwnProperty.call(settingsToUpdate, 'allowLan') &&
      SETTINGS_KEY_ALLOWLIST.has('allowLan')
    ) {
      responsePayload.requiresRestart = true;
      responsePayload.allowLan =
        settingsToUpdate.allowLan === true ||
        settingsToUpdate.allowLan === 'true' ||
        settingsToUpdate.allowLan === 1 ||
        settingsToUpdate.allowLan === '1';
    }
    if (ignoredKeys.length > 0) {
      console.warn('Blocked writing unallowlisted setting keys:', ignoredKeys);
      responsePayload.ignored = ignoredKeys;
    }
    if (
      settingsToUpdate &&
      ['geminiModel', 'geminiPrompt', 'geminiTemperature', 'currency'].some(k =>
        Object.prototype.hasOwnProperty.call(settingsToUpdate, k)
      )
    ) {
      invalidateAiCache('ai:*');
    }
    if (
      settingsToUpdate &&
      Object.prototype.hasOwnProperty.call(settingsToUpdate, 'autoBackupLocal') &&
      process.env.NODE_ENV !== 'test'
    ) {
      const abVal = settingsToUpdate.autoBackupLocal;
      const enabled = abVal !== false && abVal !== 'false' && abVal !== 0 && abVal !== '0';
      syncBackupSchedule(enabled);
    }
    const safeBroadcastSettings = {};
    const updatedSecretsStatus = {};
    for (const [k, v] of Object.entries(settingsToUpdate || {})) {
      if (!SETTINGS_KEY_ALLOWLIST.has(k)) continue;
      if (isSecretSettingKey(k)) {
        if (String(v || '').trim()) {
          updatedSecretsStatus[`${k}_set`] = true;
        }
      } else {
        safeBroadcastSettings[k] = v;
      }
    }
    if (Object.keys(updatedSecretsStatus).length > 0) {
      safeBroadcastSettings._secrets = updatedSecretsStatus;
    }
    Object.assign(safeBroadcastSettings, derivedBroadcast);
    if (Object.keys(safeBroadcastSettings).length > 0) {
      io.emit('settings_updated', safeBroadcastSettings);
    }
    res.json(responsePayload);
  } catch (error) {
    sendInternalError(res, error, 'POST /settings', { includeSuccessFalse: true });
  }
});

// 2b. Domain-scoped settings (Modular Settings Architecture)
// 3. Test Gemini API Key
router.post('/settings/test-gemini', requireRole('admin', 'owner'), async (req, res) => {
  const { modelName, apiKey: clientApiKey } = req.body || {};
  // Load the key from client payload if provided, otherwise from server DB settings or env
  const apiKey =
    (clientApiKey && String(clientApiKey).trim()) ||
    (typeof getGeminiApiKey === 'function' ? getGeminiApiKey() : '') ||
    process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ success: false, message: 'API Key is required.' });
  }
  const controller = new AbortController();
  const abortIfClosed = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', abortIfClosed);
  try {
    const rawTarget =
      (modelName && String(modelName).trim()) ||
      (typeof getGeminiModelName === 'function' ? getGeminiModelName() : 'gemini-helium');
    const targetModel =
      typeof resolveActiveGeminiModel === 'function'
        ? resolveActiveGeminiModel(rawTarget)
        : rawTarget;

    const { text } = await runInteractionWithTimeout({
      apiKey,
      model: targetModel,
      input: "Reply with EXACTLY the word 'OK' and nothing else.",
      thinkingLevel: 'minimal',
      timeoutMs: 20000,
      signal: controller.signal,
    });

    const cleanText = String(text || '').trim();
    if (cleanText.includes('OK') || cleanText.includes('ok')) {
      res.json({
        success: true,
        message: 'تم الاتصال بنجاح! النموذج المختبر: ' + targetModel,
      });
    } else {
      res.json({
        success: true,
        message: `تم الاتصال بالنموذج (${targetModel})، لكن وردت استجابة غير متوقعة: ${cleanText}`,
      });
    }
  } catch (error) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('Gemini Test Error:', error);
    }
    const status = Number(error?.status || error?.statusCode || 0);
    const errMsg =
      status === 401 || status === 403
        ? 'مفتاح API غير صالح أو لا يملك صلاحية الوصول.'
        : status === 404
          ? 'النموذج المحدد غير متوفر أو متقاعد في خدمة Gemini.'
          : status === 429
            ? 'تم تجاوز الحد المسموح للاستخدام (Rate Limit). يرجى المحاولة لاحقاً.'
            : error?.code === 'AI_TIMEOUT'
              ? 'انتهت مهلة الاتصال بخدمة Gemini.'
              : status >= 500
                ? 'خدمة Gemini غير متاحة مؤقتاً. يرجى المحاولة بعد قليل.'
                : 'تعذر الاتصال بخدمة Gemini. تحقق من الإنترنت ومفتاح API.';
    res.json({ success: false, message: 'فشل الاتصال: ' + errMsg });
  } finally {
    res.off('close', abortIfClosed);
  }
});

router.delete('/settings/secret/:key', requireRole('admin', 'owner'), (req, res) => {
  const { key } = req.params;
  if (!SETTINGS_KEY_ALLOWLIST.has(key) || !isSecretSettingKey(key)) {
    return res.status(400).json({ success: false, error: 'مفتاح غير مصرح به للحذف' });
  }
  db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  io.emit('settings_updated', { _secrets: { [`${key}_set`]: false } });
  res.json({ success: true, message: `تم حذف ${key} بنجاح` });
});

router.get('/settings/:domain', requireRole('admin', 'manager'), (req, res) => {
  try {
    if (!DOMAIN_ALLOWLIST.has(req.params.domain) || isSecretSettingKey(req.params.domain)) {
      return res.status(404).json({ success: false, error: 'Unknown settings domain' });
    }
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(req.params.domain);
    if (!row) {
      return res.json({ success: true, data: null });
    }
    let parsed;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = row.value;
    }
    res.json({ success: true, data: parsed });
  } catch (error) {
    sendInternalError(res, error, 'GET /settings/:domain', { includeSuccessFalse: true });
  }
});

router.post('/settings/:domain', requireRole('admin'), (req, res) => {
  try {
    if (!DOMAIN_ALLOWLIST.has(req.params.domain) || isSecretSettingKey(req.params.domain)) {
      return res.status(404).json({ success: false, error: 'Unknown settings domain' });
    }
    const valueToStore = JSON.stringify({
      schemaVersion: 1,
      data: req.body?.data,
      updatedAt: new Date().toISOString(),
    });
    const actor =
      req.user?.username ||
      req.user?.fullName ||
      (typeof req.user?.id === 'string' || typeof req.user?.id === 'number'
        ? `user_${req.user.id}`
        : 'admin');
    db.transaction(() => {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
        req.params.domain,
        valueToStore
      );
      appendFromActor(db, {
        actor,
        action: 'SETTING_DOMAIN_UPDATED',
        entityType: 'setting',
        entityId: req.params.domain,
        ip: req.ip,
        details: { domain: req.params.domain },
      });
    })();
    res.json({ success: true });
  } catch (error) {
    sendInternalError(res, error, 'POST /settings/:domain', { includeSuccessFalse: true });
  }
});

const ACTIVE_PRODUCT_FILTER = "(status IS NULL OR (status != 'deleted' AND status != 'archived'))";
const NON_COMPOSITE_PRODUCT_FILTER =
  "(metadata IS NULL OR COALESCE(json_extract(metadata, '$.isComposite'), 0) NOT IN (1, 'true'))";

router.get('/system/doctor/diagnose', requireRole('admin'), (req, res) => {
  try {
    // Single-pass scan over all active products instead of 10 separate table scans
    const activeProducts = db
      .prepare(`SELECT * FROM products WHERE ${ACTIVE_PRODUCT_FILTER}`)
      .all();

    const barcodeCounts = new Map();
    const dedupNameCounts = new Map();
    const dedupGroups = new Map();
    for (const p of activeProducts) {
      if (p.barcode) {
        barcodeCounts.set(p.barcode, (barcodeCounts.get(p.barcode) || 0) + 1);
      }
      const dedupKey = normalizeProductDedupKey(p.name) || String(p.name || '').trim();
      if (dedupKey) {
        dedupNameCounts.set(dedupKey, (dedupNameCounts.get(dedupKey) || 0) + 1);
        const grp = dedupGroups.get(dedupKey) || [];
        grp.push(p);
        dedupGroups.set(dedupKey, grp);
      }
    }

    let safeGroupCount = 0;
    let conflictGroupCount = 0;
    let duplicateRowsToMerge = 0;
    for (const grp of dedupGroups.values()) {
      if (grp.length < 2) continue;
      const nonCompositeGrp = grp.filter(item => {
        if (!item.metadata) return true;
        try {
          const meta =
            typeof item.metadata === 'string' ? JSON.parse(item.metadata) : item.metadata;
          return !(
            meta?.isComposite === true ||
            meta?.isComposite === 1 ||
            meta?.isComposite === 'true'
          );
        } catch {
          return true;
        }
      });
      if (nonCompositeGrp.length < 2) continue;
      const prices = new Set(
        nonCompositeGrp.map(item =>
          typeof item.sellPriceCents === 'number'
            ? item.sellPriceCents
            : Math.round((Number(item.sellPrice) || 0) * 100)
        )
      );
      const onlyPrice = prices.values().next().value;
      if (prices.size === 1 && onlyPrice > 0) {
        safeGroupCount += 1;
        duplicateRowsToMerge += nonCompositeGrp.length - 1;
      } else {
        conflictGroupCount += 1;
      }
    }

    const lossProducts = [];
    const barcodeProducts = [];
    const zeroPriceProducts = [];
    const negativeStockProducts = [];
    const zeroCostProducts = [];
    const uncategorizedProducts = [];
    const missingImageProducts = [];
    const duplicateNameProducts = [];

    for (const p of activeProducts) {
      let isComposite = false;
      if (p.metadata) {
        try {
          const meta = typeof p.metadata === 'string' ? JSON.parse(p.metadata) : p.metadata;
          isComposite =
            meta?.isComposite === true || meta?.isComposite === 1 || meta?.isComposite === 'true';
        } catch {
          isComposite = false;
        }
      }

      const buyVal = Number(p.buyPrice) || 0;
      const sellVal = Number(p.sellPrice) || 0;
      if (buyVal > sellVal || (buyVal > 0 && sellVal > 0 && buyVal === sellVal)) {
        lossProducts.push(p);
      }
      if (
        !p.barcode ||
        (barcodeCounts.get(p.barcode) || 0) > 1 ||
        isCorruptUrlBarcode(p.barcode) ||
        isShortSerialBarcode(p.barcode)
      ) {
        barcodeProducts.push(p);
      }
      if (Number(p.sellPrice) <= 0) {
        zeroPriceProducts.push(p);
      }
      if (!isComposite && (Number(p.warehouseStock) < 0 || Number(p.shopStock) < 0)) {
        negativeStockProducts.push(p);
      }
      if (!isComposite && Number(p.buyPrice) <= 0) {
        zeroCostProducts.push(p);
      }
      const cleanCat = typeof p.category === 'string' ? p.category.trim() : '';
      if (!cleanCat || ['أخرى', 'عام', 'غير مصنف'].includes(cleanCat)) {
        uncategorizedProducts.push(p);
      }
      if (!p.imageUrl) {
        missingImageProducts.push(p);
      }
      const dedupKey = normalizeProductDedupKey(p.name) || String(p.name || '').trim();
      if (dedupKey && (dedupNameCounts.get(dedupKey) || 0) > 1) {
        duplicateNameProducts.push(p);
      }
    }

    res.json({
      success: true,
      negativeStockPolicyActive: isNegativeStockPolicyActive(db),
      duplicateSummary: {
        safeGroupCount,
        conflictGroupCount,
        rowsToMerge: duplicateRowsToMerge,
      },
      data: {
        loss: lossProducts,
        barcode: barcodeProducts,
        zeroPrice: zeroPriceProducts,
        negativeStock: negativeStockProducts,
        zeroCost: zeroCostProducts,
        uncategorized: uncategorizedProducts,
        missingImages: missingImageProducts,
        duplicateNames: duplicateNameProducts,
      },
    });
  } catch (err) {
    sendInternalError(res, err, 'GET /system/doctor/diagnose', { includeSuccessFalse: true });
  }
});

const { requireIdempotency, sealIdempotencyKey } = require('../middleware/idempotencyMiddleware');

function isNegativeStockPolicyActive(dbInstance) {
  return getNegativeStockPolicy(dbInstance).allowNegativeStock;
}

function generateUniqueInternalEan13(dbInstance, usedSet) {
  const existsStmt = dbInstance.prepare(
    'SELECT 1 FROM products WHERE barcode = ? OR wholesaleBarcode = ? LIMIT 1'
  );
  for (let attempt = 0; attempt < 100; attempt++) {
    const body = String(crypto.randomInt(0, 1_000_000_000)).padStart(9, '0');
    const first12 = `299${body}`;
    const checkDigit = calculateEan13Checksum(first12);
    if (checkDigit < 0) continue;
    const ean13 = `${first12}${checkDigit}`;
    if (usedSet.has(ean13)) continue;
    if (!existsStmt.get(ean13, ean13)) {
      usedSet.add(ean13);
      return ean13;
    }
  }
  const fallbackBody = String(Date.now()).slice(-9).padStart(9, '0');
  const first12 = `299${fallbackBody}`;
  const checkDigit = Math.max(0, calculateEan13Checksum(first12));
  const fallback = `${first12}${checkDigit}`;
  usedSet.add(fallback);
  return fallback;
}

router.post(
  '/system/doctor/fix',
  requireRole('admin'),
  lockDateGuard,
  requireIdempotency,
  (req, res) => {
    const { type } = req.body; // type: 'negativeStock', 'missingBarcode', 'zeroPrice', 'loss'
    try {
      if (
        type === 'negativeStock' &&
        isNegativeStockPolicyActive(db) &&
        req.body?.confirmAccountingVariance !== true
      ) {
        return res.status(409).json({
          success: false,
          code: 'NEGATIVE_STOCK_POLICY_ACTIVE',
          requiresConfirmation: true,
          error:
            'البيع بالسالب مفعّل حالياً؛ تصفير الأرصدة السالبة تلقائياً ينشئ أرباح مخزون وهمية قبل وصول فواتير الموردين. لتنفيذ التصفير القسري يرجى إرسال confirmAccountingVariance: true.',
        });
      }
      const updateBarcodeStmt = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');
      const generatedBarcodesSet = new Set();
      let fixDocId = null;

      db.transaction(() => {
        if (type === 'negativeStock') {
          const negativeProducts = db
            .prepare(
              `SELECT id, warehouseStock, shopStock, buyPrice, buyPriceCents FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND ${NON_COMPOSITE_PRODUCT_FILTER} AND (warehouseStock < 0 OR shopStock < 0)`
            )
            .all();

          const updateWh = db.prepare('UPDATE products SET warehouseStock = 0 WHERE id = ?');
          const updateShop = db.prepare('UPDATE products SET shopStock = 0 WHERE id = ?');
          let totalFixValueCents = 0;

          for (const prod of negativeProducts) {
            const buyCents =
              typeof prod.buyPriceCents === 'number'
                ? prod.buyPriceCents
                : toCents(Number(prod.buyPrice) || 0);
            if (prod.warehouseStock < 0) {
              totalFixValueCents = addCents(
                totalFixValueCents,
                mulCents(buyCents, Math.abs(prod.warehouseStock))
              );
            }
            if (prod.shopStock < 0) {
              totalFixValueCents = addCents(
                totalFixValueCents,
                mulCents(buyCents, Math.abs(prod.shopStock))
              );
            }
          }

          const fixDoc =
            totalFixValueCents > 0
              ? recordInventoryVarianceDocAndLedger(db, {
                  rawValueCents: totalFixValueCents,
                  docPrefix: 'DOC-INV-FIX',
                  voucherType: 'Data Doctor Negative Stock Fix',
                  reference: 'Auto-fix: negative stock',
                  description: 'تصحيح تلقائي للمخزون السالب',
                  metadata: { fixedProductsCount: negativeProducts.length },
                  actorId: req.user?.id ?? null,
                })
              : null;
          fixDocId = fixDoc?.docId || null;
          const fixVoucherRef = fixDocId || 'Auto-fix: negative stock';

          for (const prod of negativeProducts) {
            const buyCents =
              typeof prod.buyPriceCents === 'number'
                ? prod.buyPriceCents
                : toCents(Number(prod.buyPrice) || 0);

            if (prod.warehouseStock < 0) {
              dbModule.recordStockLedgerEntry(db, {
                productId: prod.id,
                location: 'warehouse',
                qtyChange: Math.abs(prod.warehouseStock),
                valuationRateCents: buyCents,
                voucherType: 'تصحيح',
                voucherRef: fixVoucherRef,
                createdBy: String(req.user?.id || req.user?.username || 'system'),
              });
              updateWh.run(prod.id);
            }
            if (prod.shopStock < 0) {
              dbModule.recordStockLedgerEntry(db, {
                productId: prod.id,
                location: 'shop',
                qtyChange: Math.abs(prod.shopStock),
                valuationRateCents: buyCents,
                voucherType: 'تصحيح',
                voucherRef: fixVoucherRef,
                createdBy: String(req.user?.id || req.user?.username || 'system'),
              });
              updateShop.run(prod.id);
            }
            reconcileBatchesAfterStockChange(db, {
              productId: prod.id,
              newShopStock: Math.max(0, Number(prod.shopStock) || 0),
              newWarehouseStock: Math.max(0, Number(prod.warehouseStock) || 0),
            });
          }

          if (hasTable(db, 'product_batches')) {
            const negBatches = db
              .prepare('SELECT DISTINCT productId FROM product_batches WHERE quantityCents < 0')
              .all();
            if (negBatches.length > 0) {
              db.prepare('DELETE FROM product_batches WHERE quantityCents < 0').run();
              for (const row of negBatches) {
                syncProductExpiryBatchesMirror(db, row.productId);
              }
            }
          }
        } else if (type === 'missingBarcode' || type === 'barcode') {
          const missingOrCorrupt = db
            .prepare(`SELECT id, barcode FROM products WHERE ${ACTIVE_PRODUCT_FILTER}`)
            .all()
            .filter(prod => !prod.barcode || isCorruptUrlBarcode(prod.barcode));
          const updateBarcodeWithTsStmt = db.prepare(
            "UPDATE products SET barcode = ?, updated_at = datetime('now') WHERE id = ?"
          );
          for (const prod of missingOrCorrupt) {
            const genBarcode = generateUniqueInternalEan13(db, generatedBarcodesSet);
            updateBarcodeWithTsStmt.run(genBarcode, prod.id);
          }
          if (type === 'barcode') {
            const duplicateBarcodesList = db
              .prepare(
                `SELECT barcode FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND barcode IS NOT NULL AND barcode != '' GROUP BY barcode HAVING COUNT(barcode) > 1`
              )
              .all();
            for (const row of duplicateBarcodesList) {
              const duplicates = db
                .prepare(
                  `SELECT id FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND barcode = ? ORDER BY id ASC`
                )
                .all(row.barcode);
              for (let i = 1; i < duplicates.length; i++) {
                const genBarcode = generateUniqueInternalEan13(db, generatedBarcodesSet);
                updateBarcodeStmt.run(genBarcode, duplicates[i].id);
              }
            }
          }
        } else if (type === 'duplicateBarcode') {
          const duplicateBarcodesList = db
            .prepare(
              `SELECT barcode FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND barcode IS NOT NULL AND barcode != '' GROUP BY barcode HAVING COUNT(barcode) > 1`
            )
            .all();
          for (const row of duplicateBarcodesList) {
            const duplicates = db
              .prepare(
                `SELECT id FROM products WHERE ${ACTIVE_PRODUCT_FILTER} AND barcode = ? ORDER BY id ASC`
              )
              .all(row.barcode);
            for (let i = 1; i < duplicates.length; i++) {
              const genBarcode = generateUniqueInternalEan13(db, generatedBarcodesSet);
              updateBarcodeStmt.run(genBarcode, duplicates[i].id);
            }
          }
        } else if (type === 'zeroPrice') {
          // requires manual value from frontend for each, or a flat default
        }
      })();

      io.emit('products_updated', { refresh: true });
      io.emit('stock_ledger_updated', true);
      if (fixDocId) {
        emitDocumentsDelta(io, db, [fixDocId]);
        emitLedgerDelta(io, db, fixDocId);
      }

      try {
        logAudit(
          req.user?.username || 'system',
          'DATA_DOCTOR_FIX',
          'inventory',
          String(type),
          { type },
          req.ip
        );
      } catch {
        /* ignore audit logging failure */
      }

      const responseData = { success: true };
      sealIdempotencyKey(res, req.user?.id || 1, responseData);
      res.json(responseData);
    } catch (err) {
      if (isStockLedgerError(err)) {
        return res.status(500).json({
          success: false,
          error: 'فشل تسجيل حركة تصحيح المخزون السالب في الدفتر.',
          code: 'LEDGER_WRITE_FAILED',
        });
      }
      sendInternalError(res, err, 'POST /system/doctor/fix-negative-stock', {
        includeSuccessFalse: true,
      });
    }
  }
);

router.post('/system/doctor/merge', requireRole('admin'), lockDateGuard, (req, res) => {
  const targetProductId = req.body.targetProductId ?? req.body.masterId;
  const sourceProductIds = req.body.sourceProductIds ?? req.body.duplicateIds;
  const stockStrategy = req.body.stockStrategy === 'keep_max' ? 'keep_max' : 'sum';
  const preferStandardBarcode = Boolean(req.body.preferStandardBarcode);
  const ignoreShortSerialBarcodes = Boolean(req.body.ignoreShortSerialBarcodes);
  try {
    const result = mergeProducts(db, {
      targetProductId,
      sourceProductIds,
      stockStrategy,
      preferStandardBarcode,
      ignoreShortSerialBarcodes,
      actor: req.user?.username || req.user?.fullName || 'system',
      actorId: req.user?.id ?? null,
      recordStockLedgerEntry: dbModule.recordStockLedgerEntry,
    });
    const { merged, docId, valueDeltaCents, shopDelta, whDelta } = result;
    const targetProd = db.prepare('SELECT * FROM products WHERE id = ?').get(targetProductId);
    if (targetProd) io.emit('products_delta', [targetProd]);
    if (Array.isArray(sourceProductIds)) {
      for (const sid of sourceProductIds) {
        if (sid !== undefined && sid !== null && String(sid) !== String(targetProductId)) {
          io.emit('products_deleted', sid);
        }
      }
    }
    if (shopDelta !== 0 || whDelta !== 0) {
      io.emit('stock_ledger_updated', true);
    }
    if (docId) {
      emitDocumentsDelta(io, db, [docId]);
      emitLedgerDelta(io, db, docId);
    }
    try {
      logAudit(
        req.user?.username || 'system',
        'PRODUCT_MERGE',
        'product',
        String(targetProductId),
        {
          targetProductId,
          sourceProductIds,
          merged,
          stockStrategy,
          valueDeltaCents,
          docId,
        },
        req.ip
      );
    } catch {
      /* ignore audit logging failure */
    }
    res.json({ success: true, merged, stockStrategy, shopDelta, whDelta, valueDeltaCents, docId });
  } catch (err) {
    if (err instanceof MergeError && err.status < 500) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return sendInternalError(res, err, 'POST /system/doctor/merge', {
      includeSuccessFalse: true,
    });
  }
});

router.post(
  '/system/doctor/consolidate-duplicates',
  requireRole('admin'),
  lockDateGuard,
  (req, res) => {
    const dryRun = Boolean(req.body?.dryRun);
    const stockStrategy = req.body?.stockStrategy === 'sum' ? 'sum' : 'keep_max';
    try {
      const outcome = consolidateSafeDuplicateGroups(db, {
        dryRun,
        stockStrategy,
        actor: req.user?.username || req.user?.fullName || 'system',
        actorId: req.user?.id ?? null,
        recordStockLedgerEntry: dbModule.recordStockLedgerEntry,
      });

      if (!dryRun && outcome.mergedCount > 0) {
        io.emit('products_updated', { refresh: true });
        io.emit('stock_ledger_updated', true);
        if (outcome.docId) {
          emitDocumentsDelta(io, db, [outcome.docId]);
          emitLedgerDelta(io, db, outcome.docId);
        }
        try {
          logAudit(
            req.user?.username || 'system',
            'PRODUCT_BULK_DEDUP_CONSOLIDATE',
            'inventory',
            outcome.docId || 'bulk_dedup',
            {
              safeGroupCount: outcome.safeGroupCount,
              mergedCount: outcome.mergedCount,
              unitsRemoved: outcome.unitsRemoved,
              valueReversalCents: outcome.valueReversalCents,
              stockStrategy,
              docId: outcome.docId,
            },
            req.ip
          );
          appendFromActor(db, {
            actor: req.user?.username || req.user?.fullName || 'system',
            action: 'PRODUCT_BULK_DEDUP_CONSOLIDATE',
            entityType: 'inventory',
            entityId: outcome.docId || 'bulk_dedup',
            ip: req.ip || null,
            details: {
              safeGroupCount: outcome.safeGroupCount,
              conflictGroupCount: outcome.conflictGroupCount,
              mergedCount: outcome.mergedCount,
              unitsRemoved: outcome.unitsRemoved,
              valueReversalCents: outcome.valueReversalCents,
              stockStrategy,
              docId: outcome.docId,
            },
          });
        } catch {
          /* ignore audit logging failure */
        }
      }

      res.json({ success: true, ...outcome });
    } catch (err) {
      if (err instanceof MergeError && err.status < 500) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      return sendInternalError(res, err, 'POST /system/doctor/consolidate-duplicates', {
        includeSuccessFalse: true,
      });
    }
  }
);

router.get('/system/network', requireRole('admin', 'manager', 'cashier'), async (req, res) => {
  try {
    const terminalId = typeof req.query?.terminalId === 'string' ? req.query.terminalId : 'term_1';
    const payload = getNetworkInfoPayload(terminalId);
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    if (
      !isTestEnv &&
      payload.boundHost !== '127.0.0.1' &&
      payload.ip &&
      payload.ip !== 'localhost'
    ) {
      payload.lanSelfProbeOk = await probeLocalTcpPort(payload.ip, payload.port, 350);
    } else {
      payload.lanSelfProbeOk = payload.boundHost === '127.0.0.1' ? false : null;
    }
    res.json(payload);
  } catch (err) {
    sendInternalError(res, err, 'GET /system/network');
  }
});

router.post('/system/data-doctor/log', requireRole('admin'), (req, res) => {
  console.log('--- DATA DOCTOR ORPHAN LOG ---');
  console.log(JSON.stringify(req.body, null, 2));
  console.log('------------------------------');
  res.json({ success: true });
});

router.get('/system/audit-logs', requireRole('admin'), (req, res) => {
  try {
    const rawLimit = parseInt(String(req.query.limit ?? 100), 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 1000) : 100;
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?').all(limit);
    // Parse JSON details to return structured objects safely
    const formatted = logs.map(l => {
      let details = {};
      if (l.details) {
        try {
          details = typeof l.details === 'string' ? JSON.parse(l.details) : l.details;
        } catch {
          details = { raw: String(l.details) };
        }
      }
      return { ...l, details };
    });
    res.json(formatted);
  } catch {
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

router.get('/system/integrity', requireRole('admin'), (req, res) => {
  try {
    const { runIntegrityChecks } = require('../services/integrityCheck');
    const { getBackupStatus } = require('../services/backupService');
    let backupStatus;
    try {
      backupStatus = getBackupStatus();
    } catch {
      backupStatus = undefined;
    }
    const report = runIntegrityChecks(db, { quick: true, backupStatus });
    res.status(200).json(report);
  } catch {
    res.status(500).json({ error: 'Integrity check failed' });
  }
});

router.get('/system/backup-status', requireRole('manager', 'admin'), (req, res) => {
  try {
    const status = getBackupStatus();
    res.json(status);
  } catch {
    res.status(500).json({ error: 'Failed to fetch backup status' });
  }
});

router.post('/system/sync-offsite-backup', requireRole('admin'), async (req, res) => {
  try {
    const file = await createBackup(true);
    await waitForOffsiteIdle();
    const status = getBackupStatus();
    res.json({
      success: true,
      file,
      status,
    });
  } catch (error) {
    logError('SyncOffsiteBackup', error);
    sendInternalError(res, error, 'POST /system/sync-offsite-backup', {
      includeSuccessFalse: true,
      includeMessage: true,
    });
  }
});

router.get('/system/pre-update-check', requireRole('manager', 'admin'), (req, res) => {
  try {
    let appVersion = process.env.APP_VERSION || '1.1.1';
    if (!process.env.APP_VERSION) {
      try {
        const rootPkg = require('../../package.json');
        if (rootPkg?.version) appVersion = rootPkg.version;
      } catch {
        /* ignore */
      }
    }

    let openShifts = [];
    try {
      openShifts = db
        .prepare("SELECT id, user_id, opened_at FROM shifts WHERE status = 'open'")
        .all();
    } catch {
      openShifts = [];
    }

    const integrityRes = db.pragma('integrity_check', { simple: true });
    const integrity = integrityRes?.integrity_check ?? integrityRes;
    const journalRes = db.pragma('journal_mode', { simple: true });
    const journalMode = String(journalRes?.journal_mode ?? journalRes ?? '').toLowerCase();
    const versionRes = db.pragma('user_version', { simple: true });
    const schemaVersion = Number(versionRes?.user_version ?? versionRes ?? 0);

    let appliedMigrationsCount = 0;
    try {
      appliedMigrationsCount =
        Number(db.prepare('SELECT COUNT(*) as c FROM _migrations').get()?.c) || 0;
    } catch {
      appliedMigrationsCount = 0;
    }

    let backupStatus = null;
    try {
      backupStatus = getBackupStatus();
    } catch {
      backupStatus = null;
    }

    let lastBackupFile = null;
    try {
      if (fs.existsSync(backupsDir)) {
        const files = fs
          .readdirSync(backupsDir)
          .filter(
            f =>
              (f.startsWith('backup-') && f.endsWith('.sqlite')) ||
              (f.startsWith('superpos-') && f.endsWith('.db')) ||
              (f.startsWith('pre-migration-') && f.endsWith('.db'))
          );
        if (files.length > 0) {
          files.sort(
            (a, b) =>
              fs.statSync(path.join(backupsDir, b)).mtimeMs -
              fs.statSync(path.join(backupsDir, a)).mtimeMs
          );
          lastBackupFile = files[0];
        }
      }
    } catch {
      /* ignore */
    }

    const hasOpenShift = openShifts.length > 0;
    const integrityOk = integrity === 'ok';
    const hasRecentBackup = Boolean(
      (backupStatus && backupStatus.lastBackupAt && !backupStatus.localStale) || lastBackupFile
    );
    const serverReadyForUpdate = !hasOpenShift && integrityOk && hasRecentBackup;

    res.json({
      success: true,
      appVersion,
      schemaVersion,
      appliedMigrationsCount,
      checks: {
        openShiftsCount: openShifts.length,
        openShifts,
        integrityOk,
        journalMode,
        hasRecentBackup,
        lastBackupFile,
        lastBackupAt: backupStatus?.lastBackupAt || null,
        localAgeHours: backupStatus?.localAgeHours ?? null,
      },
      serverReadyForUpdate,
    });
  } catch (error) {
    sendInternalError(res, error, 'GET /system/pre-update-check', { includeSuccessFalse: true });
  }
});

router.get('/system/logs/export', requireRole('admin'), (req, res) => {
  try {
    let appVersion = process.env.APP_VERSION || '1.1.1';
    if (!process.env.APP_VERSION) {
      try {
        const rootPkg = require('../../package.json');
        if (rootPkg?.version) appVersion = rootPkg.version;
      } catch {
        /* ignore */
      }
    }

    const dbPath = path.join(dbDir, 'database.sqlite');
    let dbSizeBytes = null;
    try {
      if (fs.existsSync(dbPath)) {
        dbSizeBytes = fs.statSync(dbPath).size;
      }
    } catch {
      dbSizeBytes = null;
    }

    const journalRes = db.pragma('journal_mode', { simple: true });
    const journalMode = String(journalRes?.journal_mode ?? journalRes ?? '').toLowerCase();
    const versionRes = db.pragma('user_version', { simple: true });
    const schemaVersion = Number(versionRes?.user_version ?? versionRes ?? 0);

    let appliedMigrationsCount = 0;
    try {
      appliedMigrationsCount =
        Number(db.prepare('SELECT COUNT(*) as c FROM _migrations').get()?.c) || 0;
    } catch {
      appliedMigrationsCount = 0;
    }

    let auditTotal = 0;
    let lastAuditAt = null;
    try {
      const row = db
        .prepare('SELECT COUNT(*) as total, MAX(timestamp) as lastAt FROM audit_logs')
        .get();
      auditTotal = Number(row?.total) || 0;
      lastAuditAt = row?.lastAt || null;
    } catch {
      /* ignore */
    }

    const limit = Math.min(Math.max(Number(req.query?.limit) || 200, 1), 500);
    const recentServerErrors = readRecentServerErrors(limit);
    const mem = process.memoryUsage();

    res.json({
      success: true,
      exportedAt: new Date().toISOString(),
      system: {
        appVersion,
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptimeSeconds: Math.round(process.uptime()),
        memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        dbSizeBytes,
        journalMode,
        schemaVersion,
        appliedMigrationsCount,
      },
      auditSummary: {
        totalEntries: auditTotal,
        lastAuditAt,
      },
      recentServerErrorsCount: recentServerErrors.length,
      recentServerErrors,
    });
  } catch (error) {
    sendInternalError(res, error, 'GET /system/logs/export', { includeSuccessFalse: true });
  }
});

router.get('/system/golive-reset/status', requireRole('admin'), (req, res) => {
  try {
    const status = getGoLiveResetStatus(db);
    res.json({ success: true, ...status });
  } catch (error) {
    sendInternalError(res, error, 'GET /system/golive-reset/status', {
      includeSuccessFalse: true,
    });
  }
});

router.post('/system/golive-reset/verify-pin', requireRole('admin'), async (req, res) => {
  try {
    const userId = req.user?.id;
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const verification = await verifyAdminResetPin(db, userId, pin);
    if (!verification.ok) {
      return res.status(verification.status || 401).json({
        success: false,
        code: verification.code,
        error: verification.error,
      });
    }
    const status = getGoLiveResetStatus(db);
    if (status.counts.openShiftsCount > 0) {
      return res.status(409).json({
        success: false,
        code: 'OPEN_SHIFT_EXISTS',
        error: 'توجد وردية مفتوحة حالياً — يجب إغلاق الوردية قبل متابعة التصفير.',
      });
    }
    if (status.isLocked) {
      return res.status(403).json({
        success: false,
        code: 'GOLIVE_RESET_LOCKED',
        error:
          status.lockReason === 'auto_production_days'
            ? `أداة التصفير مقفلة تلقائياً لوجود مبيعات عبر ${status.distinctSaleDays} أيام مختلفة.`
            : 'أداة التصفير مقفلة نهائياً بعد انطلاق المحل.',
      });
    }
    return res.json({
      success: true,
      verified: true,
      actor: verification.actor,
      dbEpoch: status.dbEpoch,
      allowOverrideLock: !status.manualLocked,
    });
  } catch (error) {
    sendInternalError(res, error, 'POST /system/golive-reset/verify-pin', {
      includeSuccessFalse: true,
    });
  }
});

router.post('/system/golive-reset/unlock-auto', requireRole('admin'), async (req, res) => {
  try {
    const userId = req.user?.id;
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const confirmationPhrase =
      typeof req.body?.confirmationPhrase === 'string' ? req.body.confirmationPhrase.trim() : '';

    if (confirmationPhrase !== GOLIVE_AUTO_LOCK_OVERRIDE_PHRASE) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_OVERRIDE_PHRASE',
        error: `يرجى كتابة عبارة الإقرار حرفياً: «${GOLIVE_AUTO_LOCK_OVERRIDE_PHRASE}»`,
      });
    }

    const verification = await verifyAdminResetPin(db, userId, pin);
    if (!verification.ok) {
      return res.status(verification.status || 401).json({
        success: false,
        code: verification.code,
        error: verification.error,
      });
    }

    const currentStatus = getGoLiveResetStatus(db);
    if (currentStatus.manualLocked) {
      return res.status(403).json({
        success: false,
        code: 'MANUAL_LOCK_IRREVOCABLE',
        error: 'القفل اليدوي النهائي بعد الانطلاق صلب ولا يمكن فتحه مؤقتاً.',
      });
    }

    const updated = unlockAutoGoLiveResetTemporarily(db, {
      actor: verification.actor.fullName || req.user?.username || 'admin',
      actorId: verification.actor.id,
      durationMinutes: 15,
      ip: req.ip,
    });
    return res.json({ success: true, ...updated });
  } catch (error) {
    if (error && error.status === 403 && error.code === 'MANUAL_LOCK_IRREVOCABLE') {
      return res.status(403).json({
        success: false,
        code: error.code,
        error: error.message,
      });
    }
    sendInternalError(res, error, 'POST /system/golive-reset/unlock-auto', {
      includeSuccessFalse: true,
    });
  }
});

router.post('/system/golive-reset/lock', requireRole('admin'), async (req, res) => {
  try {
    const userId = req.user?.id;
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const verification = await verifyAdminResetPin(db, userId, pin);
    if (!verification.ok) {
      return res.status(verification.status || 401).json({
        success: false,
        code: verification.code,
        error: verification.error,
      });
    }
    const updated = lockGoLiveReset(db, {
      actor: verification.actor.fullName || req.user?.username || 'admin',
      actorId: verification.actor.id,
      ip: req.ip,
    });
    return res.json({ success: true, ...updated });
  } catch (error) {
    sendInternalError(res, error, 'POST /system/golive-reset/lock', {
      includeSuccessFalse: true,
    });
  }
});

module.exports = { router, setIo };
