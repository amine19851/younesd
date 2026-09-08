const { db } = require('../db');

function lockDateGuard(req, res, next) {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'lockDate'").get();
    const lockDateStr = row?.value?.trim() || '';

    if (lockDateStr.length > 0) {
      const lockDate = new Date(lockDateStr);
      const today = new Date();

      lockDate.setUTCHours(0, 0, 0, 0);
      today.setUTCHours(0, 0, 0, 0);

      // If a request tries to modify data and the system is locked
      if (today < lockDate) {
        return res.status(403).json({
          success: false,
          error: `النظام مقفل حتى تاريخ ${lockDateStr}. لا يمكن تعديل أو إنشاء سجلات في هذه الفترة.`,
        });
      }
    }
    next();
  } catch (err) {
    console.error('[LockDateGuard] Failed to verify lock date:', err);
    next(); // Fail open if DB fails, to prevent locking entire system accidentally
  }
}

module.exports = { lockDateGuard };
