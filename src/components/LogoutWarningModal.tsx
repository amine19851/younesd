import React, { useState } from 'react';
import { AlertTriangle, Lock, ShieldAlert, X, Loader2 } from 'lucide-react';
import { AuthAPI } from '../api/client';
import { getErrorStatus } from '../shared/utils/offlineMutation';

export interface LogoutWarningModalProps {
  isOpen: boolean;
  unsentCount: number;
  onClose: () => void;
  onConfirm: () => void;
  lang?: 'ar' | 'fr';
}

export function LogoutWarningModal({
  isOpen,
  unsentCount,
  onClose,
  onConfirm,
  lang = 'ar',
}: LogoutWarningModalProps) {
  const [pin, setPin] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState('');
  const [isServerOffline, setIsServerOffline] = useState(false);
  const [typedConfirmation, setTypedConfirmation] = useState('');

  if (!isOpen) return null;

  const handleVerifyAndLogout = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pin || pin.length < 4 || isVerifying) return;

    setIsVerifying(true);
    setError('');

    try {
      // Reuse existing server PIN authentication mechanism (POST /api/auth/login-owner)
      await AuthAPI.loginOwner(pin);
      onConfirm();
    } catch (err) {
      const status = getErrorStatus(err);
      if (typeof status === 'number' && status > 0) {
        const rawPayload =
          err && typeof err === 'object' && 'payload' in err
            ? (err as { payload?: { code?: string } | null }).payload
            : null;
        const body = typeof rawPayload === 'object' && rawPayload !== null ? rawPayload : {};
        if (body.code === 'TOO_MANY_ATTEMPTS') {
          setError(
            lang === 'ar'
              ? 'محاولات كثيرة جداً — يرجى الانتظار قليلاً'
              : 'Trop de tentatives — veuillez patienter'
          );
        } else {
          setError(
            lang === 'ar' ? 'الرمز السري للمالك غير صحيح' : 'Code PIN propriétaire incorrect'
          );
        }
      } else {
        // Server unreachable over network — enable offline fallback typed confirmation
        setIsServerOffline(true);
        setError(
          lang === 'ar'
            ? 'الخادم غير متصل — لا يمكن التحقق من الرمز السري عن بُعد'
            : 'Serveur inaccessible — vérification PIN impossible hors ligne'
        );
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const handleOfflineConfirm = () => {
    const requiredText = lang === 'ar' ? 'تأكيد' : 'confirmer';
    if (typedConfirmation.trim().toLowerCase() === requiredText) {
      onConfirm();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="logout-warning-modal"
      className="fixed inset-0 z-[9999] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-rose-100 dark:border-rose-900 max-w-md w-full p-6 relative overflow-hidden">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 left-4 p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-all"
          aria-label={lang === 'ar' ? 'إغلاق' : 'Fermer'}
        >
          <X size={18} />
        </button>

        {/* Warning Icon & Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-100 dark:border-rose-800 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0 shadow-sm">
            <AlertTriangle size={24} />
          </div>
          <div>
            <h3 className="text-lg font-black text-slate-900 dark:text-slate-100 leading-tight">
              {lang === 'ar'
                ? 'تنبيه: مبيعات معلقة في الصندوق الصادر'
                : 'Attention: Ventes en attente d’envoi'}
            </h3>
            <p className="text-xs font-bold text-rose-600 dark:text-rose-400 mt-0.5">
              {lang === 'ar'
                ? `يوجد ${unsentCount} عملية بيع لم تُسجل على الخادم بعد`
                : `${unsentCount} vente(s) non enregistrée(s) sur le serveur`}
            </p>
          </div>
        </div>

        {/* Warning Explanation Body */}
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800 rounded-2xl p-4 text-xs font-medium text-amber-900 dark:text-amber-200 mb-5 leading-relaxed space-y-2">
          <p>
            {lang === 'ar'
              ? 'تسجيل الخروج أو مسح بيانات المتصفح في هذا الوقت قد يؤدي لفقدان المبيعات المعلقة نهائياً وعدم مطابقة الحسابات المالية.'
              : 'La déconnexion ou la suppression des données du navigateur maintenant risque de perdre définitivement ces ventes.'}
          </p>
          <p className="font-bold">
            {lang === 'ar'
              ? '• يُنصح بالانتظار حتى عودة الاتصال ومزامنة المبيعات تلقائياً.'
              : '• Il est recommandé d’attendre la reconnexion et la synchronisation.'}
          </p>
        </div>

        {/* Verification Form */}
        {!isServerOffline ? (
          <form onSubmit={handleVerifyAndLogout} className="space-y-4">
            <div>
              <label
                htmlFor="owner-pin-input"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {lang === 'ar'
                  ? 'أدخل الرمز السري للمالك لتأكيد الخروج:'
                  : 'Entrez le PIN propriétaire pour confirmer:'}
              </label>
              <div className="relative">
                <input
                  id="owner-pin-input"
                  data-testid="owner-pin-input"
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  maxLength={12}
                  value={pin}
                  onChange={e => setPin(e.target.value)}
                  placeholder="••••"
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                />
                <Lock
                  size={16}
                  className="absolute top-1/2 -translate-y-1/2 right-3 text-slate-400 pointer-events-none"
                />
              </div>
              {error && (
                <p
                  data-testid="pin-error-message"
                  className="text-xs font-bold text-rose-600 dark:text-rose-400 mt-1"
                >
                  {error}
                </p>
              )}
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition-colors"
              >
                {lang === 'ar' ? 'إلغاء والعودة' : 'Annuler et rester'}
              </button>
              <button
                type="submit"
                disabled={pin.length < 4 || isVerifying}
                data-testid="confirm-logout-button"
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-bold text-xs transition-colors flex items-center justify-center gap-2 shadow-sm shadow-rose-600/20"
              >
                {isVerifying && <Loader2 size={14} className="animate-spin" />}
                <span>{lang === 'ar' ? 'تأكيد الخروج' : 'Confirmer la sortie'}</span>
              </button>
            </div>
          </form>
        ) : (
          /* Offline fallback: explicit typed confirmation */
          <div className="space-y-4">
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
              <ShieldAlert size={16} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {lang === 'ar' ? 'الخادم غير متصل' : 'Serveur déconnecté'}
                </p>
                <p>
                  {lang === 'ar'
                    ? 'لتأكيد الخروج رغم خطر فقدان المبيعات، اكتب كلمة "تأكيد" أدناه:'
                    : 'Pour forcer la sortie malgré le risque, écrivez "confirmer" :'}
                </p>
              </div>
            </div>

            <input
              type="text"
              data-testid="offline-confirmation-input"
              value={typedConfirmation}
              onChange={e => setTypedConfirmation(e.target.value)}
              placeholder={lang === 'ar' ? 'اكتب كلمة: تأكيد' : 'Tapez: confirmer'}
              className="w-full px-4 py-2 rounded-xl border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-bold text-center text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition-colors"
              >
                {lang === 'ar' ? 'إلغاء والعودة' : 'Annuler et rester'}
              </button>
              <button
                type="button"
                onClick={handleOfflineConfirm}
                disabled={
                  typedConfirmation.trim().toLowerCase() !== (lang === 'ar' ? 'تأكيد' : 'confirmer')
                }
                data-testid="force-logout-button"
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white font-bold text-xs transition-colors shadow-sm shadow-rose-600/20"
              >
                {lang === 'ar' ? 'خروج قسري' : 'Forcer la déconnexion'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
