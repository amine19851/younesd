const { db } = require('../db');
const { getAlgiersDate, getTodayAlgiers } = require('../services/profitService');

function toNormalizedYmd(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ymd = getAlgiersDate(trimmed);
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const check = new Date(`${ymd}T00:00:00Z`);
  if (isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== ymd) return null;
  return ymd;
}

function collectCandidateDates(req) {
  const candidates = [];
  const body = req.body && typeof req.body === 'object' ? req.body : {};

  const pushRaw = val => {
    if (typeof val === 'string' && val.trim()) candidates.push(val.trim());
  };

  pushRaw(body.date);
  pushRaw(body.issueDate);
  pushRaw(body.purchaseDate);
  pushRaw(body.lastDepreciationDate);
  pushRaw(body.closedAt);
  pushRaw(body.newDoc?.date);
  pushRaw(body.expense?.date);
  pushRaw(body.loan?.issueDate);
  pushRaw(body.payment?.date);
  pushRaw(body.asset?.purchaseDate);
  pushRaw(body.asset?.lastDepreciationDate);
  if (Array.isArray(body.entries)) {
    for (const entry of body.entries) {
      pushRaw(entry?.date);
    }
  }

  // Check target document / invoice / loan / shift date when modifying existing records
  const pathStr = String(req.originalUrl || req.path || '');
  const invoiceId = req.params?.invoiceId;
  const recordId = req.params?.id;
  const originalDocId = body.originalDocId;

  if (invoiceId) {
    if (pathStr.includes('/suppliers/invoices/')) {
      const si = db
        .prepare('SELECT date FROM supplier_invoices WHERE id = ?')
        .get(String(invoiceId));
      if (si?.date) pushRaw(si.date);
    } else {
      const doc = db.prepare('SELECT date FROM documents WHERE id = ?').get(String(invoiceId));
      if (doc?.date) pushRaw(doc.date);
    }
  }

  if (recordId) {
    if (pathStr.includes('/supplier-invoices/')) {
      const si = db
        .prepare('SELECT date FROM supplier_invoices WHERE id = ?')
        .get(String(recordId));
      if (si?.date) pushRaw(si.date);
    } else if (pathStr.includes('/loans/') && !pathStr.includes('/payment')) {
      const loan = db.prepare('SELECT issueDate FROM loans WHERE id = ?').get(String(recordId));
      if (loan?.issueDate) pushRaw(loan.issueDate);
    } else if (
      pathStr.includes('/shifts/') &&
      !pathStr.includes('/close') &&
      !pathStr.includes('/cash-event')
    ) {
      const shift = db.prepare('SELECT opened_at FROM shifts WHERE id = ?').get(String(recordId));
      if (shift?.opened_at) pushRaw(shift.opened_at);
    }
  }

  if (originalDocId) {
    const origDoc = db
      .prepare('SELECT date FROM documents WHERE id = ?')
      .get(String(originalDocId));
    if (origDoc?.date) pushRaw(origDoc.date);
  }

  if (candidates.length === 0) {
    candidates.push(getTodayAlgiers());
  }

  return candidates;
}

function lockDateGuard(req, res, next) {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'lockDate'").get();
    const lockDateStr = row?.value?.trim() || '';

    if (!lockDateStr) {
      return next();
    }

    const normalizedLockDate = toNormalizedYmd(lockDateStr);
    if (!normalizedLockDate) {
      return res.status(403).json({
        success: false,
        code: 'LOCK_DATE_INVALID',
        error: 'تاريخ الإقفال المحاسبي غير صالح في الإعدادات. يرجى مراجعة المدير.',
      });
    }

    const rawDates = collectCandidateDates(req);
    for (const raw of rawDates) {
      const targetYmd = toNormalizedYmd(raw);
      if (!targetYmd) {
        return res.status(403).json({
          success: false,
          code: 'LOCK_DATE_VIOLATION',
          error: `تاريخ العملية غير صالح مقارنة بتاريخ الإقفال (${normalizedLockDate}).`,
        });
      }
      if (targetYmd <= normalizedLockDate) {
        return res.status(403).json({
          success: false,
          code: 'LOCK_DATE_VIOLATION',
          error: `الفترة مقفلة حتى تاريخ ${normalizedLockDate}. لا يمكن إنشاء أو تعديل سجلات بتاريخ ${targetYmd}.`,
        });
      }
    }

    return next();
  } catch (err) {
    console.error('[LockDateGuard] Failed to verify lock date:', err);
    return res.status(503).json({
      success: false,
      code: 'LOCK_DATE_CHECK_FAILED',
      error: 'تعذّر التحقق من تاريخ الإقفال المحاسبي. تم حظر العملية حمايةً لسلامة الدفاتر.',
    });
  }
}

module.exports = { lockDateGuard, toNormalizedYmd };
