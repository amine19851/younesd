import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  UserPlus,
  KeyRound,
  Trash2,
  ShieldCheck,
  Loader2,
  AlertCircle,
  Power,
} from 'lucide-react';
import { UsersAPI, type AdminUserRecord } from '../../../api/client';
import { useStore } from '../../../store/useStore';
import { Modal } from '../../../shared/components/Modal';
import { normalizeArabicNumerals } from '../../../shared/utils/normalizeArabic';
import toast from 'react-hot-toast';

const ROLE_LABELS: Record<AdminUserRecord['role'], string> = {
  admin: 'مدير النظام (المالك)',
  manager: 'مشرف / مسيّر',
  cashier: 'كاشير (نقطة البيع)',
};

export default function UsersSettings() {
  const currentUser = useStore(state => state.currentUser);
  const isAdmin = currentUser?.role?.name === 'admin';

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(isAdmin);
  const [error, setError] = useState('');

  // Create modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createUsername, setCreateUsername] = useState('');
  const [createRole, setCreateRole] = useState<AdminUserRecord['role']>('cashier');
  const [createPin, setCreatePin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Reset PIN modal
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null);
  const [resetPin, setResetPin] = useState('');
  const [resetError, setResetError] = useState('');

  // Confirm delete modal
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRecord | null>(null);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError('');
    try {
      const data = await UsersAPI.getAll();
      setUsers(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر جلب قائمة المستخدمين');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    UsersAPI.getAll()
      .then(data => {
        if (!cancelled) {
          setUsers(Array.isArray(data) ? data : []);
          setError('');
        }
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'تعذّر جلب قائمة المستخدمين');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const cleanName = createName.trim();
    if (!cleanName) {
      setFormError('يرجى إدخال اسم الموظف الكامل');
      return;
    }
    if (!/^\d{6,12}$/.test(createPin)) {
      setFormError('الرمز السري (PIN) يجب أن يتكون من 6 إلى 12 رقماً');
      return;
    }

    setSubmitting(true);
    try {
      await UsersAPI.create({
        fullName: cleanName,
        username: createUsername.trim() || undefined,
        role: createRole,
        pin: createPin,
      });
      toast.success('تم إنشاء حساب المستخدم بنجاح');
      setShowCreateModal(false);
      setCreateName('');
      setCreateUsername('');
      setCreateRole('cashier');
      setCreatePin('');
      await loadUsers();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذّر إنشاء المستخدم');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRoleChange = async (user: AdminUserRecord, nextRole: AdminUserRecord['role']) => {
    if (user.role === nextRole) return;
    try {
      await UsersAPI.update(user.id, { role: nextRole });
      toast.success('تم تحديث صلاحية المستخدم بنجاح');
      await loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تعذّر تحديث الصلاحية');
    }
  };

  const handleToggleActive = async (user: AdminUserRecord) => {
    const nextStatus = user.status === 'active' ? 'inactive' : 'active';
    try {
      await UsersAPI.update(user.id, { status: nextStatus });
      toast.success(nextStatus === 'active' ? 'تم تفعيل الحساب' : 'تم تعطيل الحساب وإلغاء جلساته');
      await loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تعذّر تغيير حالة الحساب');
    }
  };

  const handleResetPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError('');
    if (!/^\d{6,12}$/.test(resetPin)) {
      setResetError('الرمز السري الجديد يجب أن يتكون من 6 إلى 12 رقماً');
      return;
    }
    setSubmitting(true);
    try {
      await UsersAPI.update(resetTarget.id, {
        new_pin: resetPin,
        force_password_change: true,
      });
      toast.success('تم تعيين الرمز المؤقت وإلغاء الجلسات السابقة');
      setResetTarget(null);
      setResetPin('');
      await loadUsers();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'تعذّر إعادة تعيين الرمز السري');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteUser = async (user: AdminUserRecord) => {
    setDeleteTarget(user);
  };

  const confirmDeleteUser = async () => {
    if (!deleteTarget) return;
    setSubmitting(true);
    try {
      await UsersAPI.delete(deleteTarget.id);
      toast.success('تم حذف المستخدم بنجاح');
      setDeleteTarget(null);
      await loadUsers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تعذّر حذف المستخدم');
      setDeleteTarget(null);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isAdmin) {
    return (
      <div
        dir="rtl"
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-8 text-center"
      >
        <ShieldCheck className="w-10 h-10 text-amber-500 mx-auto mb-3" />
        <h2 className="text-lg font-black text-slate-800 dark:text-slate-100 mb-1">
          المستخدمون والصلاحيات
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          إدارة حسابات الموظفين والأدوار متاحة حصرياً لمدير النظام.
        </p>
      </div>
    );
  }

  return (
    <div dir="rtl" className="space-y-6">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-800 dark:text-slate-100">
                المستخدمون والصلاحيات
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                إنشاء حسابات الكاشير والمشرفين، تعديل الأدوار، وإعادة تعيين الرمز السري (PIN).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setFormError('');
              setShowCreateModal(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>إضافة مستخدم جديد</span>
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="py-12 flex items-center justify-center text-slate-500 dark:text-slate-400 gap-2 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
            <span>جاري تحميل المستخدمين...</span>
          </div>
        ) : users.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            لا توجد حسابات مسجلة حالياً.
          </div>
        ) : (
          <div className="space-y-3">
            {users.map(user => {
              const isPrimaryAdmin = user.username === 'admin' || user.id === 1;
              const isSelf = currentUser?.id === user.id;
              const isActive = user.status === 'active';

              return (
                <div
                  key={user.id}
                  className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {user.fullName}
                      </span>
                      {user.username && (
                        <span className="text-xs text-slate-400 font-mono" dir="ltr">
                          @{user.username}
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          isActive
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isActive ? 'نشط' : 'معطّل'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      الدور: {ROLE_LABELS[user.role] || user.role}
                      {user.mustChangeCredentials ? ' · يُطلب تغيير الرمز عند الدخول' : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`دور ${user.fullName}`}
                      value={user.role}
                      disabled={isPrimaryAdmin}
                      onChange={e =>
                        void handleRoleChange(user, e.target.value as AdminUserRecord['role'])
                      }
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50"
                    >
                      <option value="cashier">كاشير</option>
                      <option value="manager">مشرف</option>
                      <option value="admin">مدير</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(user);
                        setResetPin('');
                        setResetError('');
                      }}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold transition-colors"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>تغيير PIN</span>
                    </button>

                    <button
                      type="button"
                      disabled={isPrimaryAdmin || isSelf}
                      onClick={() => void handleToggleActive(user)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold transition-colors disabled:opacity-40"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{isActive ? 'تعطيل' : 'تفعيل'}</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`حذف ${user.fullName}`}
                      disabled={isPrimaryAdmin || isSelf}
                      onClick={() => void handleDeleteUser(user)}
                      className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-red-950/50 dark:hover:bg-red-900/50 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 transition-colors disabled:opacity-30"
                      title="حذف المستخدم"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create User Modal */}
      <Modal
        isOpen={showCreateModal}
        onClose={() => !submitting && setShowCreateModal(false)}
        title="إضافة مستخدم جديد"
      >
        <form dir="rtl" onSubmit={handleCreateUser} className="space-y-4 p-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              الاسم الكامل
            </label>
            <input
              type="text"
              value={createName}
              onChange={e => setCreateName(e.target.value)}
              placeholder="مثال: أحمد الكاشير"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم المستخدم (اختياري)
            </label>
            <input
              type="text"
              dir="ltr"
              value={createUsername}
              onChange={e => setCreateUsername(e.target.value)}
              placeholder="cashier_2"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              الدور
            </label>
            <select
              value={createRole}
              onChange={e => setCreateRole(e.target.value as AdminUserRecord['role'])}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="cashier">كاشير (نقطة البيع)</option>
              <option value="manager">مشرف / مسيّر</option>
              <option value="admin">مدير النظام</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              الرمز السري المؤقت (6 إلى 12 رقماً)
            </label>
            <input
              type="password"
              dir="ltr"
              maxLength={12}
              value={createPin}
              onChange={e =>
                setCreatePin(normalizeArabicNumerals(e.target.value).replace(/\D/g, ''))
              }
              placeholder="••••••"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-center tracking-widest text-base font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              required
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setShowCreateModal(false)}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <span>حفظ المستخدم</span>
              )}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset PIN Modal */}
      <Modal
        isOpen={!!resetTarget}
        onClose={() => !submitting && setResetTarget(null)}
        title={`إعادة تعيين الرمز السري: ${resetTarget?.fullName || ''}`}
      >
        <form dir="rtl" onSubmit={handleResetPinSubmit} className="space-y-4 p-4">
          {resetError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{resetError}</span>
            </div>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            سيتم إنهاء كافة جلسات هذا المستخدم وإلزامه بتغيير الرمز المؤقت عند تسجيل الدخول التالي.
          </p>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              الرمز السري المؤقت الجديد (6 إلى 12 رقماً)
            </label>
            <input
              type="password"
              dir="ltr"
              maxLength={12}
              value={resetPin}
              onChange={e =>
                setResetPin(normalizeArabicNumerals(e.target.value).replace(/\D/g, ''))
              }
              placeholder="••••••"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-center tracking-widest text-base font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              required
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setResetTarget(null)}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>تعيين الرمز</span>}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete User Confirmation Modal */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => !submitting && setDeleteTarget(null)}
        title={`تأكيد حذف المستخدم: ${deleteTarget?.fullName || ''}`}
      >
        <div dir="rtl" className="space-y-4 p-4">
          <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-700 dark:text-red-300 font-bold leading-relaxed">
            تنبيه: سيتم حذف أو تعطيل صلاحية دخول هذا الحساب وإنهاء كافة جلساته النشطة. هل أنت متأكد
            من المتابعة؟
          </div>
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setDeleteTarget(null)}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void confirmDeleteUser()}
              data-testid="confirm-delete-user-btn"
              className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>تأكيد الحذف</span>}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
