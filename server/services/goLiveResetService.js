const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { runMigrations } = require('../migrate');
const { AUDIT_CHAIN_KEY } = require('../config/auditChainKey');
const { appendAudit, appendFromActor, verifyChain } = require('./auditLog.service');
const { isActiveOwnerById, loginWithPin } = require('./auth.service');
const { getAlgiersDate } = require('../utils/algiersDate');

const GO_LIVE_RESET_MODES = Object.freeze([
  'operational_reset',
  'clean_slate_keep_setup',
  'factory_wipe',
]);

const GO_LIVE_CONFIRMATION_PHRASE = 'تأكيد الانطلاق';
const GOLIVE_AUTO_LOCK_OVERRIDE_PHRASE = 'أقر بأن المحل في مرحلة التجربة';
const AUTO_LOCK_SALE_DAYS_THRESHOLD = 7;

const SYSTEM_DB_EPOCH_KEY = 'system_db_epoch';
const GOLIVE_RESET_LOCKED_KEY = 'golive_reset_locked';
const GOLIVE_RESET_LOCKED_AT_KEY = 'golive_reset_locked_at';
const GOLIVE_RESET_LOCKED_BY_KEY = 'golive_reset_locked_by';
const GOLIVE_AUTO_LOCK_OVERRIDE_UNTIL_KEY = 'golive_auto_lock_override_until';
const GOLIVE_AUTO_LOCK_OVERRIDE_BY_KEY = 'golive_auto_lock_override_by';

// Keys never carried over across a Go-Live Reset (lockDate would block new production day,
// epoch is regenerated fresh, and lock/override flags start clean on a freshly reset DB).
const NON_CARRIED_SETTINGS_KEYS = new Set([
  'lockDate',
  SYSTEM_DB_EPOCH_KEY,
  GOLIVE_RESET_LOCKED_KEY,
  GOLIVE_RESET_LOCKED_AT_KEY,
  GOLIVE_RESET_LOCKED_BY_KEY,
  GOLIVE_AUTO_LOCK_OVERRIDE_UNTIL_KEY,
  GOLIVE_AUTO_LOCK_OVERRIDE_BY_KEY,
]);

function makeResetError(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function hasTable(dbHandle, tableName) {
  try {
    const row = dbHandle
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName);
    return Boolean(row);
  } catch {
    return false;
  }
}

function safeCount(dbHandle, tableName, whereSql = '') {
  if (!hasTable(dbHandle, tableName)) return 0;
  try {
    const query = whereSql
      ? `SELECT COUNT(*) AS c FROM "${tableName}" WHERE ${whereSql}`
      : `SELECT COUNT(*) AS c FROM "${tableName}"`;
    const row = dbHandle.prepare(query).get();
    return Number(row?.c) || 0;
  } catch {
    return 0;
  }
}

function getSettingValue(dbHandle, key) {
  if (!hasTable(dbHandle, 'settings')) return null;
  try {
    const row = dbHandle.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row && typeof row.value === 'string' ? row.value : null;
  } catch {
    return null;
  }
}

function getOrCreateDbEpoch(dbHandle) {
  if (!dbHandle || !hasTable(dbHandle, 'settings')) return null;
  const existing = getSettingValue(dbHandle, SYSTEM_DB_EPOCH_KEY);
  if (existing && existing.trim()) {
    return existing.trim();
  }
  const freshEpoch = crypto.randomUUID();
  try {
    dbHandle
      .prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
      .run(SYSTEM_DB_EPOCH_KEY, freshEpoch);
    const resolved = getSettingValue(dbHandle, SYSTEM_DB_EPOCH_KEY);
    return resolved && resolved.trim() ? resolved.trim() : freshEpoch;
  } catch {
    return existing || null;
  }
}

function countDistinctActiveSaleDays(dbHandle) {
  if (!hasTable(dbHandle, 'documents')) return 0;
  try {
    const rows = dbHandle
      .prepare(
        `SELECT date FROM documents
         WHERE type = 'sale'
           AND (status IS NULL OR status NOT IN ('cancelled', 'ملغاة'))
           AND COALESCE(CASE WHEN json_valid(metadata) = 1 THEN json_extract(metadata, '$.isVoided') END, 0) != 1
           AND date IS NOT NULL
           AND length(date) >= 10`
      )
      .all();
    const days = new Set();
    for (const r of rows) {
      const ymd = getAlgiersDate(r.date);
      if (ymd) days.add(ymd);
    }
    return days.size;
  } catch {
    return 0;
  }
}

function getGoLiveResetStatus(dbHandle, { nowMs = Date.now() } = {}) {
  const salesCount = safeCount(
    dbHandle,
    'documents',
    "type = 'sale' AND (status IS NULL OR status NOT IN ('cancelled', 'ملغاة'))"
  );
  const documentsCount = safeCount(dbHandle, 'documents');
  const ledgerCount = safeCount(dbHandle, 'ledger');
  const shiftsCount = safeCount(dbHandle, 'shifts');
  const openShiftsCount = safeCount(dbHandle, 'shifts', "status = 'open'");
  const productsCount = safeCount(
    dbHandle,
    'products',
    "status IS NULL OR status NOT IN ('deleted', 'archived')"
  );
  const customersCount = safeCount(
    dbHandle,
    'customers',
    "status IS NULL OR status NOT IN ('deleted', 'archived')"
  );
  const suppliersCount = safeCount(
    dbHandle,
    'suppliers',
    "(isArchived IS NULL OR isArchived = 0) AND (status IS NULL OR status != 'archived')"
  );
  const mobileDevicesCount = safeCount(dbHandle, 'mobile_devices', 'is_active = 1');
  const expensesCount = safeCount(dbHandle, 'expenses');
  const supplierInvoicesCount = safeCount(dbHandle, 'supplier_invoices');
  const purchaseOrdersCount = safeCount(dbHandle, 'purchase_orders');

  const distinctSaleDays = countDistinctActiveSaleDays(dbHandle);
  const manualLocked = getSettingValue(dbHandle, GOLIVE_RESET_LOCKED_KEY) === 'true';
  const autoLocked = distinctSaleDays > AUTO_LOCK_SALE_DAYS_THRESHOLD;
  const rawOverrideUntil = getSettingValue(dbHandle, GOLIVE_AUTO_LOCK_OVERRIDE_UNTIL_KEY);
  const overrideUntilMs = rawOverrideUntil ? Date.parse(rawOverrideUntil) : NaN;
  const autoLockOverridden =
    !manualLocked && autoLocked && Number.isFinite(overrideUntilMs) && overrideUntilMs > nowMs;
  const autoLockOverrideUntil = autoLockOverridden ? new Date(overrideUntilMs).toISOString() : null;
  const autoLockOverrideRemainingSec = autoLockOverridden
    ? Math.max(1, Math.ceil((overrideUntilMs - nowMs) / 1000))
    : 0;
  const isLocked = manualLocked || (autoLocked && !autoLockOverridden);
  const lockReason = manualLocked
    ? 'manual'
    : autoLocked && !autoLockOverridden
      ? 'auto_production_days'
      : null;
  const lockedAt = getSettingValue(dbHandle, GOLIVE_RESET_LOCKED_AT_KEY);
  const lockedBy = getSettingValue(dbHandle, GOLIVE_RESET_LOCKED_BY_KEY);
  const dbEpoch = getOrCreateDbEpoch(dbHandle);

  return {
    counts: {
      salesCount,
      documentsCount,
      ledgerCount,
      shiftsCount,
      openShiftsCount,
      productsCount,
      customersCount,
      suppliersCount,
      mobileDevicesCount,
      expensesCount,
      supplierInvoicesCount,
      purchaseOrdersCount,
    },
    distinctSaleDays,
    autoLockThresholdDays: AUTO_LOCK_SALE_DAYS_THRESHOLD,
    manualLocked,
    autoLocked,
    autoLockOverridden,
    autoLockOverrideUntil,
    autoLockOverrideRemainingSec,
    autoLockOverridePhrase: GOLIVE_AUTO_LOCK_OVERRIDE_PHRASE,
    isLocked,
    lockReason,
    lockedAt,
    lockedBy,
    dbEpoch,
    confirmationPhrase: GO_LIVE_CONFIRMATION_PHRASE,
  };
}

async function verifyAdminResetPin(dbHandle, userId, rawPin) {
  const ownerCheck = isActiveOwnerById(dbHandle, userId);
  if (!ownerCheck.ok) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_OWNER_REQUIRED',
      error: 'هذا الإجراء محصور بحساب المدير النشط (Admin) فقط.',
    };
  }
  const cleanPin = typeof rawPin === 'string' ? rawPin.trim() : '';
  if (!cleanPin) {
    return {
      ok: false,
      status: 400,
      code: 'PIN_REQUIRED',
      error: 'يرجى إدخال الرمز السري (PIN) للمدير لتأكيد العملية.',
    };
  }
  const loginResult = await loginWithPin(dbHandle, userId, cleanPin);
  if (!loginResult.ok) {
    return {
      ok: false,
      status: 401,
      code: loginResult.code || 'INVALID_PIN',
      error: 'الرمز السري (PIN) غير صحيح.',
    };
  }
  return {
    ok: true,
    actor: {
      id: loginResult.user.id,
      fullName: loginResult.user.fullName,
      role: loginResult.user.role?.name || 'admin',
    },
  };
}

function lockGoLiveReset(dbHandle, { actor = 'admin', actorId = null, ip = null } = {}) {
  const nowIso = new Date().toISOString();
  const actorLabel = String(actor || 'admin').trim() || 'admin';
  dbHandle.transaction(() => {
    const upsert = dbHandle.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    upsert.run(GOLIVE_RESET_LOCKED_KEY, 'true');
    upsert.run(GOLIVE_RESET_LOCKED_AT_KEY, nowIso);
    upsert.run(GOLIVE_RESET_LOCKED_BY_KEY, actorLabel);
    if (hasTable(dbHandle, 'audit_log')) {
      appendFromActor(dbHandle, {
        actor: actorLabel,
        actorId,
        actorRole: 'admin',
        action: 'SYSTEM_GOLIVE_RESET_LOCKED',
        entityType: 'system',
        entityId: 'golive_reset',
        details: { lockedAt: nowIso },
        ip,
      });
    }
  })();
  return getGoLiveResetStatus(dbHandle);
}

function unlockAutoGoLiveResetTemporarily(
  dbHandle,
  { actor = 'admin', actorId = null, durationMinutes = 15, ip = null, nowMs = Date.now() } = {}
) {
  const manualLocked = getSettingValue(dbHandle, GOLIVE_RESET_LOCKED_KEY) === 'true';
  if (manualLocked) {
    throw makeResetError(
      'MANUAL_LOCK_IRREVOCABLE',
      'القفل اليدوي النهائي بعد الانطلاق صلب ولا يمكن فتحه مؤقتاً.',
      403
    );
  }
  const safeMinutes = Math.min(Math.max(Number(durationMinutes) || 15, 1), 60);
  const untilIso = new Date(nowMs + safeMinutes * 60 * 1000).toISOString();
  const actorLabel = String(actor || 'admin').trim() || 'admin';
  dbHandle.transaction(() => {
    const upsert = dbHandle.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    upsert.run(GOLIVE_AUTO_LOCK_OVERRIDE_UNTIL_KEY, untilIso);
    upsert.run(GOLIVE_AUTO_LOCK_OVERRIDE_BY_KEY, actorLabel);
    if (hasTable(dbHandle, 'audit_log')) {
      appendFromActor(dbHandle, {
        actor: actorLabel,
        actorId,
        actorRole: 'admin',
        action: 'SYSTEM_GOLIVE_AUTO_LOCK_OVERRIDDEN',
        entityType: 'system',
        entityId: 'golive_reset',
        details: { overrideUntil: untilIso, durationMinutes: safeMinutes },
        ip,
      });
    }
  })();
  return getGoLiveResetStatus(dbHandle, { nowMs });
}

function getCommonColumns(sourceDb, targetDb, tableName) {
  if (!hasTable(sourceDb, tableName) || !hasTable(targetDb, tableName)) return [];
  const srcCols = new Set(sourceDb.pragma(`table_info("${tableName}")`).map(c => c.name));
  const tgtCols = targetDb.pragma(`table_info("${tableName}")`).map(c => c.name);
  return tgtCols.filter(col => srcCols.has(col));
}

function copyTableRows(sourceDb, targetDb, tableName, options = {}) {
  const cols = getCommonColumns(sourceDb, targetDb, tableName);
  if (cols.length === 0) return 0;

  const whereSql = options.whereSql ? ` WHERE ${options.whereSql}` : '';
  const selectSql = `SELECT ${cols.map(c => `"${c}"`).join(', ')} FROM "${tableName}"${whereSql}`;
  const rows = sourceDb.prepare(selectSql).all();

  if (options.clearTargetFirst) {
    targetDb.prepare(`DELETE FROM "${tableName}"`).run();
  }

  const placeholders = cols.map(() => '?').join(', ');
  const insertSql = `INSERT INTO "${tableName}" (${cols.map(c => `"${c}"`).join(', ')}) VALUES (${placeholders})`;
  const insertStmt = targetDb.prepare(insertSql);

  let copied = 0;
  for (const row of rows) {
    const nextRow = typeof options.transformRow === 'function' ? options.transformRow(row) : row;
    if (nextRow === null || nextRow === undefined) continue;
    insertStmt.run(...cols.map(c => (c in nextRow ? nextRow[c] : null)));
    copied++;
  }
  return copied;
}

function extractImageBasename(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const trimmed = imageUrl.trim().split('?')[0].split('#')[0];
  if (!trimmed) return null;
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
    const rel = trimmed.replace(/^\/?uploads\//, '');
    if (!rel || rel.includes('/') || rel.includes('\\') || rel.includes('..')) {
      return null;
    }
    return path.basename(rel);
  }
  return null;
}

function hashFileSha256Sync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function copyDirRecursiveSync(srcDir, destDir, excludeNames = new Set()) {
  if (!srcDir || !fs.existsSync(srcDir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (excludeNames.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursiveSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(srcPath, destPath);
      count++;
    }
  }
  return count;
}

/**
 * Creates a verified mandatory pre-reset backup via SQLite VACUUM INTO + SHA-256 manifest
 * + companion `.attachments` and `.uploads` directories BEFORE any destructive Go-Live swap.
 */
function createPreGoLiveBackup({ sourceDbPath, backupsDir, uploadsDir = null }) {
  if (!sourceDbPath || !fs.existsSync(sourceDbPath)) {
    throw makeResetError('SOURCE_DB_NOT_FOUND', 'ملف قاعدة البيانات الأصلي غير موجود.', 404);
  }
  if (!backupsDir) {
    throw makeResetError('BACKUPS_DIR_REQUIRED', 'مسار مجلد النسخ الاحتياطية غير محدد.', 400);
  }
  fs.mkdirSync(backupsDir, { recursive: true });

  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const backupFileName = `pre-golive-reset-${stamp}.db`;
  const backupPath = path.join(backupsDir, backupFileName);
  const stagingPath = `${backupPath}.tmp-${process.pid}`;

  const srcDb = new Database(sourceDbPath);
  try {
    try {
      srcDb.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* ignore checkpoint warning on non-WAL db */
    }
    if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath);
    srcDb.prepare('VACUUM INTO ?').run(stagingPath);
  } finally {
    srcDb.close();
  }

  // Verify the backup copy before publishing it
  const verifyDb = new Database(stagingPath, { readonly: true });
  try {
    const res = verifyDb.pragma('integrity_check', { simple: true });
    const integrity = res?.integrity_check ?? res;
    if (integrity !== 'ok') {
      throw makeResetError(
        'PRE_RESET_BACKUP_CORRUPT',
        `فشل فحص سلامة النسخة الاحتياطية الاستباقية: ${integrity}`,
        500
      );
    }
  } finally {
    verifyDb.close();
  }

  fs.renameSync(stagingPath, backupPath);

  const sha256 = hashFileSha256Sync(backupPath);
  const manifestPath = `${backupPath}.manifest.json`;
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        file: backupFileName,
        reason: 'pre-golive-reset',
        createdAt: now.toISOString(),
        sha256,
        sizeBytes: fs.statSync(backupPath).size,
      },
      null,
      2
    ),
    'utf8'
  );

  // Copy companion attachments & uploads when present
  if (uploadsDir && fs.existsSync(uploadsDir)) {
    const attSrc = path.join(uploadsDir, 'attachments');
    if (fs.existsSync(attSrc)) {
      copyDirRecursiveSync(attSrc, `${backupPath}.attachments`);
    }
    copyDirRecursiveSync(uploadsDir, `${backupPath}.uploads`, new Set(['attachments']));
  }

  return {
    backupPath,
    backupFileName,
    manifestPath,
    sha256,
  };
}

/**
 * Builds a brand-new, fully migrated, integrity-verified SQLite database file at `targetDbPath`
 * according to the selected Go-Live Reset mode, without ever running DELETE on `audit_log` or `ledger`.
 */
function buildCleanGoLiveDatabase({
  sourceDbPath,
  targetDbPath,
  mode = 'operational_reset',
  options = {},
  actor = 'admin',
  actorId = null,
  preResetBackupFile = null,
  auditChainKey = AUDIT_CHAIN_KEY,
  allowOverrideLock = false,
}) {
  if (!GO_LIVE_RESET_MODES.includes(mode)) {
    throw makeResetError(
      'INVALID_RESET_MODE',
      `وضع التصفير غير صالح: ${String(mode)}. الأوضاع المدعومة: ${GO_LIVE_RESET_MODES.join(', ')}`,
      400
    );
  }
  if (!sourceDbPath || !fs.existsSync(sourceDbPath)) {
    throw makeResetError('SOURCE_DB_NOT_FOUND', 'ملف قاعدة البيانات الأصلي غير موجود.', 404);
  }
  if (!targetDbPath) {
    throw makeResetError('TARGET_DB_REQUIRED', 'مسار قاعدة البيانات الجديدة مطلوب.', 400);
  }

  const keepProducts = mode === 'operational_reset' && options.keepProducts !== false;
  const zeroProductStock = mode === 'operational_reset' && Boolean(options.zeroProductStock);
  const keepCustomers = mode === 'operational_reset' && options.keepCustomers !== false;
  const keepSuppliers = mode === 'operational_reset' && options.keepSuppliers !== false;
  const keepOcrAliases = mode === 'operational_reset' && options.keepOcrAliases !== false;
  const keepPromotions = mode === 'operational_reset' && options.keepPromotions !== false;
  const keepExpenseTemplates =
    mode === 'operational_reset' && options.keepExpenseTemplates !== false;

  const sourceDb = new Database(sourceDbPath, { readonly: true });
  let previousStatus;
  let freshDb = null;

  try {
    previousStatus = getGoLiveResetStatus(sourceDb);
    if (previousStatus.counts.openShiftsCount > 0) {
      throw makeResetError(
        'OPEN_SHIFT_EXISTS',
        'توجد وردية كاشير مفتوحة حالياً — يجب إغلاق جميع الورديات المفتوحة قبل تصفير البيانات.',
        409
      );
    }
    if (previousStatus.manualLocked || (previousStatus.isLocked && !allowOverrideLock)) {
      throw makeResetError(
        'GOLIVE_RESET_LOCKED',
        previousStatus.manualLocked
          ? 'أداة التصفير مقفلة نهائياً بعد الانطلاق الفعلي لحماية بيانات المحل.'
          : `أداة التصفير مقفلة تلقائياً لأن النظام يحتوي مبيعات حقيقية عبر ${previousStatus.distinctSaleDays} أيام مختلفة (أكثر من ${AUTO_LOCK_SALE_DAYS_THRESHOLD} أيام).`,
        403
      );
    }

    // Prepare clean target staging file
    fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(targetDbPath + suffix)) {
        fs.unlinkSync(targetDbPath + suffix);
      }
    }

    freshDb = new Database(targetDbPath);
    freshDb.pragma('journal_mode = WAL');
    freshDb.pragma('synchronous = FULL');
    freshDb.pragma('foreign_keys = ON');
    runMigrations(freshDb, { preMigrationBackup: false });

    const nextDbEpoch = crypto.randomUUID();
    const keptImageNames = new Set();
    const preservedCounts = {
      users: 0,
      settings: 0,
      products: 0,
      customers: 0,
      suppliers: 0,
      itemAliases: 0,
      supplierAliases: 0,
      promotions: 0,
      expenseTemplates: 0,
    };

    freshDb.transaction(() => {
      if (mode === 'operational_reset' || mode === 'clean_slate_keep_setup') {
        // Clear migration-seeded defaults in FK-safe order before carrying over live setup
        freshDb.prepare('DELETE FROM users').run();
        freshDb.prepare('DELETE FROM roles').run();
        freshDb.prepare('DELETE FROM branches').run();

        copyTableRows(sourceDb, freshDb, 'branches');
        copyTableRows(sourceDb, freshDb, 'roles');
        preservedCounts.users = copyTableRows(sourceDb, freshDb, 'users', {
          transformRow: row => ({
            ...row,
            token_version: (Number(row.token_version) || 1) + 1,
          }),
        });

        // Fallback safety: if source somehow had 0 users, keep at least default admin
        if (preservedCounts.users === 0) {
          throw makeResetError(
            'NO_USERS_TO_PRESERVE',
            'لم يُعثر على أي حسابات مستخدمين لنقلها في قاعدة البيانات المصدر.',
            500
          );
        }

        preservedCounts.settings = copyTableRows(sourceDb, freshDb, 'settings', {
          clearTargetFirst: true,
          transformRow: row => {
            if (!row || NON_CARRIED_SETTINGS_KEYS.has(row.key)) return null;
            return row;
          },
        });

        if (mode === 'operational_reset') {
          const keptProductIds = new Set();
          if (keepProducts) {
            preservedCounts.products = copyTableRows(sourceDb, freshDb, 'products', {
              whereSql: "status IS NULL OR status != 'deleted'",
              transformRow: row => {
                keptProductIds.add(Number(row.id));
                const imgBase = extractImageBasename(row.imageUrl);
                if (imgBase) keptImageNames.add(imgBase);
                if (!zeroProductStock) return row;
                return {
                  ...row,
                  shopStock: 0,
                  warehouseStock: 0,
                };
              },
            });
          }

          if (keepCustomers) {
            preservedCounts.customers = copyTableRows(sourceDb, freshDb, 'customers', {
              whereSql: "status IS NULL OR status != 'deleted'",
              transformRow: row => {
                const next = { ...row };
                if ('currentDebt' in next) next.currentDebt = 0;
                if ('currentDebtCents' in next) next.currentDebtCents = 0;
                if ('creditBalance' in next) next.creditBalance = 0;
                if ('creditBalanceCents' in next) next.creditBalanceCents = 0;
                if ('lifetimeValue' in next) next.lifetimeValue = 0;
                if ('lifetimeValueCents' in next) next.lifetimeValueCents = 0;
                if ('loyaltyPoints' in next) next.loyaltyPoints = 0;
                if ('totalDebt' in next) next.totalDebt = 0;
                return next;
              },
            });
          }

          const keptSupplierIds = new Set();
          if (keepSuppliers) {
            preservedCounts.suppliers = copyTableRows(sourceDb, freshDb, 'suppliers', {
              whereSql:
                "(isArchived IS NULL OR isArchived = 0) AND (status IS NULL OR status != 'archived')",
              transformRow: row => {
                keptSupplierIds.add(String(row.id));
                const next = { ...row };
                if ('debt' in next) next.debt = 0;
                if ('outstandingBalance' in next) next.outstandingBalance = 0;
                if ('balanceCents' in next) next.balanceCents = 0;
                return next;
              },
            });
          }

          if (keepOcrAliases && keepProducts && keptProductIds.size > 0) {
            preservedCounts.itemAliases = copyTableRows(sourceDb, freshDb, 'item_aliases', {
              transformRow: row =>
                keptProductIds.has(Number(row.internal_product_id)) ? row : null,
            });
          }

          if (keepOcrAliases && keepSuppliers && keptSupplierIds.size > 0) {
            preservedCounts.supplierAliases = copyTableRows(sourceDb, freshDb, 'supplier_aliases', {
              transformRow: row =>
                keptSupplierIds.has(String(row.internal_supplier_id)) ? row : null,
            });
          }

          if (keepPromotions) {
            preservedCounts.promotions = copyTableRows(sourceDb, freshDb, 'promotions');
          }

          if (keepExpenseTemplates) {
            preservedCounts.expenseTemplates = copyTableRows(
              sourceDb,
              freshDb,
              'expense_templates'
            );
          }
        }
      } else {
        // factory_wipe: fresh DB with migration defaults (1 branch, 3 roles, default Admin with must_change_credentials=1)
        freshDb
          .prepare(
            "UPDATE users SET username = COALESCE(username, 'admin'), must_change_credentials = 1 WHERE id = 1"
          )
          .run();
        preservedCounts.users = safeCount(freshDb, 'users');

        const safeDefaults = [
          ['geminiModel', 'gemini-4-hydrogen'],
          ['geminiTemperature', '0.2'],
          ['autoBackupLocal', 'true'],
          ['geminiPrompt', ''],
          ['storeFooter', 'شكراً لزيارتكم!'],
        ];
        const insertSetting = freshDb.prepare(
          'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
        );
        for (const [k, v] of safeDefaults) {
          insertSetting.run(k, v);
        }
        preservedCounts.settings = safeDefaults.length;
      }

      // Stamp new DB epoch UUID so every terminal detects reset and wipes stale Dexie/Outbox
      freshDb
        .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
        .run(SYSTEM_DB_EPOCH_KEY, nextDbEpoch);

      // Seal Genesis Audit Entry #1 in fresh audit_log (signed with AUDIT_CHAIN_KEY)
      appendAudit(freshDb, {
        actorId: actorId != null && Number.isInteger(Number(actorId)) ? Number(actorId) : null,
        actorRole: 'admin',
        action: 'SYSTEM_GOLIVE_RESET',
        entity: 'system',
        entityId: nextDbEpoch,
        chainKey: auditChainKey,
        payload: {
          actor: String(actor || 'admin'),
          mode,
          options: {
            keepProducts,
            zeroProductStock,
            keepCustomers,
            keepSuppliers,
            keepOcrAliases,
            keepPromotions,
            keepExpenseTemplates,
            deleteOldBackups: mode === 'factory_wipe' && Boolean(options.deleteOldBackups),
          },
          preResetBackupFile: preResetBackupFile ? path.basename(preResetBackupFile) : null,
          previousCounts: previousStatus.counts,
          preservedCounts,
        },
      });
    })();

    // Strict post-build verification before allowing swap
    const integrityRes = freshDb.pragma('integrity_check', { simple: true });
    const integrity = integrityRes?.integrity_check ?? integrityRes;
    if (integrity !== 'ok') {
      throw makeResetError(
        'FRESH_DB_INTEGRITY_FAILED',
        `فشل فحص سلامة القاعدة النظيفة: ${integrity}`,
        500
      );
    }

    const fkViolations = freshDb.pragma('foreign_key_check');
    if (Array.isArray(fkViolations) && fkViolations.length > 0) {
      throw makeResetError(
        'FRESH_DB_FK_FAILED',
        `فشل فحص ترابط المفاتيح الأجنبية في القاعدة النظيفة (${fkViolations.length} مخالفة).`,
        500
      );
    }

    const chainCheck = verifyChain(freshDb, { chainKey: auditChainKey });
    if (!chainCheck.ok || chainCheck.checked < 1) {
      throw makeResetError(
        'FRESH_DB_AUDIT_CHAIN_FAILED',
        'فشل التحقق من سلسلة التدقيق المختومة في القاعدة النظيفة.',
        500
      );
    }

    // Flush WAL so targetDbPath is self-contained with no lingering -wal data
    freshDb.pragma('wal_checkpoint(TRUNCATE)');

    return {
      success: true,
      mode,
      dbEpoch: nextDbEpoch,
      targetDbPath,
      keptImageNames: Array.from(keptImageNames),
      previousStatus,
      preservedCounts,
    };
  } finally {
    try {
      sourceDb.close();
    } catch {
      /* ignore close error */
    }
    if (freshDb) {
      try {
        freshDb.close();
      } catch {
        /* ignore close error */
      }
    }
  }
}

/**
 * Cleans up uploads/ and uploads/attachments/ according to the chosen Go-Live Reset mode.
 * Always wipes attachments (test OCR scans/receipts). Preserves kept product images only in Mode 1.
 */
function cleanupUploadsForGoLive({
  uploadsDir,
  mode = 'operational_reset',
  keepProducts = true,
  keptImageNames = [],
}) {
  const result = { removedAttachments: 0, removedImages: 0, keptImages: 0 };
  if (!uploadsDir || !fs.existsSync(uploadsDir)) return result;

  const attachmentsDir = path.join(uploadsDir, 'attachments');
  if (fs.existsSync(attachmentsDir)) {
    for (const entry of fs.readdirSync(attachmentsDir)) {
      try {
        fs.rmSync(path.join(attachmentsDir, entry), { recursive: true, force: true });
        result.removedAttachments++;
      } catch {
        /* best effort cleanup */
      }
    }
  }

  const preserveSet =
    mode === 'operational_reset' && keepProducts ? new Set(keptImageNames) : new Set();

  for (const entry of fs.readdirSync(uploadsDir, { withFileTypes: true })) {
    if (entry.name === 'attachments') continue;
    if (preserveSet.has(entry.name)) {
      result.keptImages++;
      continue;
    }
    try {
      fs.rmSync(path.join(uploadsDir, entry.name), { recursive: true, force: true });
      result.removedImages++;
    } catch {
      /* best effort cleanup */
    }
  }

  return result;
}

/**
 * Optionally prunes older test backups during Mode 3 (`factory_wipe`) when explicitly requested,
 * while ALWAYS preserving the newly created `pre-golive-reset-*.db` safety backup and its companions.
 */
function pruneOldBackupsForFactoryWipe({ backupsDir, keepBackupPath }) {
  const removed = [];
  if (!backupsDir || !fs.existsSync(backupsDir) || !keepBackupPath) {
    return { removedCount: 0, removed };
  }
  const keepBaseName = path.basename(keepBackupPath);
  for (const entry of fs.readdirSync(backupsDir)) {
    // Always preserve the freshly generated pre-golive-reset safety backup & its companions
    if (entry === keepBaseName || entry.startsWith(`${keepBaseName}.`)) {
      continue;
    }
    const isKnownBackup =
      /^(superpos-|backup-|pre-migration-|pre-golive-reset-)/.test(entry) &&
      /\.(db|sqlite|spbak|enc|json|attachments|uploads)$/i.test(entry);
    if (!isKnownBackup) continue;
    try {
      fs.rmSync(path.join(backupsDir, entry), { recursive: true, force: true });
      removed.push(entry);
    } catch {
      /* best effort */
    }
  }
  return { removedCount: removed.length, removed };
}

module.exports = {
  GO_LIVE_RESET_MODES,
  GO_LIVE_CONFIRMATION_PHRASE,
  GOLIVE_AUTO_LOCK_OVERRIDE_PHRASE,
  AUTO_LOCK_SALE_DAYS_THRESHOLD,
  SYSTEM_DB_EPOCH_KEY,
  GOLIVE_RESET_LOCKED_KEY,
  GOLIVE_AUTO_LOCK_OVERRIDE_UNTIL_KEY,
  GOLIVE_AUTO_LOCK_OVERRIDE_BY_KEY,
  getOrCreateDbEpoch,
  getGoLiveResetStatus,
  verifyAdminResetPin,
  lockGoLiveReset,
  unlockAutoGoLiveResetTemporarily,
  createPreGoLiveBackup,
  buildCleanGoLiveDatabase,
  cleanupUploadsForGoLive,
  pruneOldBackupsForFactoryWipe,
};
