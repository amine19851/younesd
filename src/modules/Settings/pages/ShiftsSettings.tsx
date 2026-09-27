import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import { Shield, Lock, Key } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiFetch } from '../../../api/client';

export default function ShiftsSettings() {
  const settings = useStore(state => state.settings);
  const updateSettings = useStore(state => state.updateSettings);

  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmittingPassword, setIsSubmittingPassword] = useState(false);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error('كلمة المرور الجديدة غير متطابقة مع التأكيد');
      return;
    }
    if (newPassword.length < 8) {
      toast.error('يجب ألا تقل كلمة المرور عن 8 أحرف');
      return;
    }
    setIsSubmittingPassword(true);
    try {
      const res = await apiFetch<{ success: boolean; error?: string }>(
        '/api/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({ currentPassword, newPassword }),
        }
      );
      if (res?.success) {
        toast.success('تم تغيير كلمة المرور بنجاح ✅');
        setShowPasswordModal(false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        toast.error(res?.error || 'فشل تغيير كلمة المرور، يرجى التأكد من كلمة المرور الحالية');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور';
      toast.error(msg);
    } finally {
      setIsSubmittingPassword(false);
    }
  };

  const handleChange = (key: string, value: unknown) => {
    updateSettings({ [key]: value });
    if (key === 'allowNegativeStock') {
      try {
        localStorage.setItem('younes_negstock', JSON.stringify(value));
      } catch {
        // ignore storage error
      }
      apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ allowNegativeStock: value }),
      }).catch(() => {});
      if (value) {
        toast.success('تم تفعيل البيع بالسالب بنجاح');
      } else {
        toast('تم تعطيل البيع بالسالب', { icon: 'ℹ️' });
      }
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">الورديات والصلاحيات (RBAC)</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          إدارة حماية النظام، إغلاق الورديات، وتحديد تواريخ الإقفال المالي.
        </p>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Lock Date */}
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
          <div className="flex items-start gap-4">
            <div className="p-2 bg-amber-100 text-amber-700 rounded-lg">
              <Lock className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <label className="block text-sm font-bold text-slate-800 mb-1">
                تاريخ الإقفال المحاسبي (Lock Date)
              </label>
              <p className="text-xs text-slate-600 mb-3">
                يمنع التعديل أو الحذف على أي حركة مالية أو فاتورة قبل هذا التاريخ.
              </p>
              <input
                type="date"
                value={(settings.lockDate as string) || ''}
                onChange={e => handleChange('lockDate', e.target.value)}
                className="w-full sm:w-64 bg-white border border-amber-300 text-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>
          </div>
        </div>

        {/* Security Switches */}
        <div>
          <h3 className="text-sm font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Shield className="w-4 h-4 text-slate-400" />
            سياسات الحماية
          </h3>
          <div className="space-y-4">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!settings.requirePinForVoid}
                onChange={e => handleChange('requirePinForVoid', e.target.checked)}
                className="w-5 h-5 mt-0.5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
              <div>
                <span className="block text-sm font-bold text-slate-700">
                  طلب رمز المشرف لإلغاء الفواتير
                </span>
                <span className="block text-xs text-slate-500 mt-1">
                  لا يمكن للكاشير العادي إلغاء فاتورة بعد حفظها بدون رمز مرور المشرف.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!settings.enforceShiftBalance}
                onChange={e => handleChange('enforceShiftBalance', e.target.checked)}
                className="w-5 h-5 mt-0.5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
              <div>
                <span className="block text-sm font-bold text-slate-700">
                  إلزام تطابق الدرج عند إغلاق الوردية
                </span>
                <span className="block text-xs text-slate-500 mt-1">
                  يمنع إغلاق الوردية إذا كان هناك عجز أو زيادة غير مبررة في الصندوق.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!settings.allowNegativeStock}
                onChange={e => handleChange('allowNegativeStock', e.target.checked)}
                className="w-5 h-5 mt-0.5 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
              <div>
                <span className="block text-sm font-bold text-slate-700">
                  السماح بالبيع بالسالب (Negative Stock)
                </span>
                <span className="block text-xs text-slate-500 mt-1">
                  يسمح ببيع المنتجات حتى لو كان رصيدها في المخزن صفر.
                </span>
              </div>
            </label>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-6 border-t border-slate-100 flex gap-3">
          <button
            type="button"
            onClick={() => setShowPasswordModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white text-sm font-bold rounded-xl transition-colors"
          >
            <Key className="w-4 h-4" />
            تغيير كلمة مرور المشرف
          </button>
        </div>
      </div>

      {/* Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 border border-slate-100 animate-in fade-in zoom-in-95">
            <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
              <Key className="w-5 h-5 text-indigo-600" />
              تغيير كلمة المرور
            </h3>
            <p className="text-xs text-slate-500">
              يجب أن تتكون كلمة المرور الجديدة من 8 خانات على الأقل.
            </p>
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  كلمة المرور الحالية
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  كلمة المرور الجديدة
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                  dir="ltr"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  تأكيد كلمة المرور الجديدة
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                  dir="ltr"
                />
              </div>
              <div className="flex gap-2 pt-2 justify-end">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPassword}
                  className="px-5 py-2 text-sm font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md transition-colors disabled:opacity-50"
                >
                  {isSubmittingPassword ? 'جارٍ التحديث...' : 'تحديث كلمة المرور'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
