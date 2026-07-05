import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;

/**
 * يقوم بتشفير كلمة المرور أو الرمز السري
 */
export const hashPassword = (plain: string): string => {
  if (!plain) return '';
  return bcrypt.hashSync(plain, SALT_ROUNDS);
};

/**
 * يتحقق من تطابق النص الصريح مع الـ Hash المعمى
 */
export const verifyPassword = (plain: string, hash: string): boolean => {
  if (!plain || !hash) return false;

  // 🔒 كل كلمات المرور يجب أن تُخزَّن كـ bcrypt hash. لا يوجد أي مسار رجعي للنص الصريح.
  // (migratePasswords يُشغَّل عند الإقلاع لترقية أي بيانات قديمة قبل الوصول إلى هنا)
  if (!hash.startsWith('$2a$') && !hash.startsWith('$2b$') && !hash.startsWith('$2y$')) {
    return false;
  }

  return bcrypt.compareSync(plain, hash);
};
