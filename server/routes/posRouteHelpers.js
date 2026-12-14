const { verifySupervisorPin } = require('../services/auth.service');

const safeJsonParse = (value, fallback) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

function parseDocJsonFields(doc) {
  if (!doc) return doc;
  const out = { ...doc };
  if (typeof out.details === 'string') out.details = safeJsonParse(out.details, {});
  if (typeof out.metadata === 'string') out.metadata = safeJsonParse(out.metadata, {});
  return out;
}

function normalizeCancelReason(reason) {
  if (reason === undefined || reason === null) return '';
  const s = String(reason).trim();
  return s.length > 500 ? s.slice(0, 500) : s;
}

async function enforceVoidPinPolicy(dbInstance, reqBody) {
  const { supervisorPin, pin } = reqBody || {};
  const requirePinRow = dbInstance
    .prepare("SELECT value FROM settings WHERE key = 'requirePinForVoid'")
    .get();
  const requirePinForVoid = requirePinRow?.value === 'true' || requirePinRow?.value === '1';
  if (!requirePinForVoid) {
    const supplied =
      typeof (supervisorPin || pin) === 'string' ? (supervisorPin || pin).trim() : '';
    if (supplied) {
      const check = await verifySupervisorPin(dbInstance, supplied);
      if (check.ok) {
        return { ok: true, supervisorVerified: true, supervisor: check.supervisor };
      }
    }
    return { ok: true, supervisorVerified: false, supervisor: null };
  }
  const check = await verifySupervisorPin(dbInstance, supervisorPin || pin);
  if (!check.ok) {
    if (check.code === 'VOID_PIN_REQUIRED') {
      return {
        ok: false,
        status: 403,
        code: 'VOID_PIN_REQUIRED',
        error: 'مطلوب رمز المشرف (PIN) لإتمام العملية',
      };
    }
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SUPERVISOR_PIN',
      error: 'رمز المشرف غير صحيح',
    };
  }
  return { ok: true, supervisorVerified: true, supervisor: check.supervisor };
}

module.exports = {
  safeJsonParse,
  parseDocJsonFields,
  normalizeCancelReason,
  enforceVoidPinPolicy,
};
