import { logger } from '../../shared/utils/logger';
import { useStore, type AppState, type AppUser } from '../../store/useStore';
import { hashPassword } from './password';

/**
 * Migration Script
 * يقوم بالمرور على جميع المستخدمين المخزنين، وإذا كانت كلمات المرور
 * أو أرقام الدخول السريعة غير مشفرة، فإنه يقوم بتشفيرها وتحديث قاعدة البيانات.
 */
export const migratePasswords = () => {
  const store = useStore.getState() as AppState;
  const users = store.users;

  let migrated = false;
  const newUsers = users.map((user: AppUser) => {
    const updated = { ...user };

    // تشفير كلمة المرور إذا لم تكن مشفرة بالفعل
    if (user.password && !user.password.startsWith('$2')) {
      updated.password = hashPassword(user.password);
      migrated = true;
    }

    // تشفير رمز الدخول (PIN) إذا لم يكن مشفراً
    if (user.pin && !user.pin.startsWith('$2')) {
      updated.pin = hashPassword(user.pin);
      migrated = true;
    }

    return updated;
  });

  if (migrated) {
    store.setUsers(newUsers);
    logger.debug('✅ [Security Migration] Legacy passwords have been successfully encrypted.');
  } else {
    logger.debug('✅ [Security Migration] All passwords are secure. No migration needed.');
  }
};
