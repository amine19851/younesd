import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShoppingCart, KeyRound, User, Eye, EyeOff, Loader2, AlertCircle } from 'lucide-react';
import { useAuth } from '../store/auth';
import { UsersAPI } from '../api/client';
import toast from 'react-hot-toast';
import { resumeBlockedItems } from '../db/outbox';

const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 30;

export default function Login({ onLogin }: { onLogin: () => void }) {
  const { login, loading } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldError, setFieldError] = useState<{ username?: string; password?: string }>({});
  const [formError, setFormError] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [lockUntil, setLockUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const usernameRef = useRef<HTMLInputElement>(null);

  // Recovery State
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isRecovering, setIsRecovering] = useState(false);

  // Auto-focus the first field on mount (UX).
  useEffect(() => {
    usernameRef.current?.focus();
  }, []);

  // Tick only while locked. All setState calls live inside the interval
  // callback (allowed), never synchronously in the effect body.
  useEffect(() => {
    if (lockUntil === null) return;
    const id = window.setInterval(() => {
      if (Date.now() >= lockUntil) {
        setLockUntil(null);
      } else {
        setNow(Date.now());
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [lockUntil]);

  // Derived values (no extra state -> no set-state-in-effect).
  const secondsLeft = lockUntil ? Math.max(0, Math.ceil((lockUntil - now) / 1000)) : 0;
  const isLocked = secondsLeft > 0;
  const submitDisabled = loading || isLocked || !username.trim() || !password;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (isLocked || loading) return;

    const errs: { username?: string; password?: string } = {};
    if (!username.trim()) errs.username = 'أدخل اسم المستخدم';
    if (!password) errs.password = 'أدخل كلمة السر';
    setFieldError(errs);
    if (Object.keys(errs).length > 0) return;

    const ok = await login(username.trim(), password);
    if (!ok) {
      const err = useAuth.getState().error || '';
      const low = err.toLowerCase();
      let msg = err || 'اسم المستخدم أو كلمة السر غير صحيحة';
      if (low.includes('network') || low.includes('fetch') || low.includes('timed out')) {
        msg = 'تعذّر الاتصال بالخادم. تحقّق من الشبكة وحاول مجدداً.';
      } else if (
        low.includes('401') ||
        low.includes('invalid credentials') ||
        low.includes('unauthorized')
      ) {
        msg = 'اسم المستخدم أو كلمة السر غير صحيحة';
      }
      setPassword('');
      setFormError(msg);
      toast.error(msg);
      const next = attempts + 1;
      if (next >= MAX_ATTEMPTS) {
        setAttempts(0);
        setNow(Date.now());
        setLockUntil(Date.now() + LOCK_SECONDS * 1000);
      } else {
        setAttempts(next);
      }
      return;
    }
    setAttempts(0);
    setLockUntil(null);
    setFormError('');
    await resumeBlockedItems();
    onLogin();
  }

  async function handleRecover(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (newPassword.length < 8) {
      return setFormError('كلمة السر يجب أن تكون 8 أحرف على الأقل');
    }
    if (newPassword !== confirmPassword) {
      return setFormError('كلمتا السر غير متطابقتين');
    }

    setIsRecovering(true);
    try {
      const res = await UsersAPI.recoverPassword({ recoveryKey, newPassword });
      if (res.success) {
        toast.success('تم تغيير كلمة السر بنجاح! يرجى تسجيل الدخول.');
        setIsRecoveryMode(false);
        setRecoveryKey('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'فشل الاسترجاع');
    } finally {
      setIsRecovering(false);
    }
  }

  return (
    <div
      className="h-screen w-full bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 relative overflow-hidden"
      dir="rtl"
    >
      {/* Liquid orbs background */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] rounded-full bg-indigo-500/20 dark:bg-indigo-500/10 blur-[100px] pointer-events-none transform-gpu" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] rounded-full bg-emerald-500/20 dark:bg-emerald-500/10 blur-[100px] pointer-events-none transform-gpu" />
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="w-full max-w-sm z-10"
      >
        <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-2xl border border-white dark:border-slate-800 rounded-3xl px-8 py-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.4)]">
          <div className="flex flex-col items-center mb-8">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-500 to-emerald-400 p-0.5 mb-4 shadow-lg shadow-indigo-500/20">
              <div className="w-full h-full bg-white dark:bg-slate-900 rounded-[14px] flex items-center justify-center">
                <ShoppingCart className="w-8 h-8 text-indigo-600 dark:text-indigo-400" />
              </div>
            </div>
            <h1 className="text-3xl font-black text-slate-800 dark:text-slate-100 mb-1 tracking-tight">
              YOUNES POS
            </h1>
            <p className="text-slate-500 dark:text-slate-400 text-xs font-semibold">
              سجّل الدخول للمتابعة
            </p>
          </div>
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <fieldset disabled={loading || isLocked} className="space-y-5 border-none p-0 m-0">
              {/* Username */}
              <div className="space-y-1.5">
                <label
                  htmlFor="login-username"
                  className="block text-xs font-bold text-slate-600 dark:text-slate-300 pr-1"
                >
                  اسم المستخدم
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none">
                    <User className="h-4 w-4 text-slate-400" />
                  </div>
                  <input
                    id="login-username"
                    ref={usernameRef}
                    type="text"
                    name="username"
                    autoComplete="username"
                    data-testid="username"
                    value={username}
                    aria-invalid={!!fieldError.username}
                    aria-describedby={fieldError.username ? 'login-username-error' : undefined}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setUsername(e.target.value);
                      if (fieldError.username) setFieldError(p => ({ ...p, username: undefined }));
                    }}
                    className="w-full min-h-[52px] text-[15px] bg-slate-50/50 dark:bg-slate-900/50 backdrop-blur-sm border border-slate-200/50 dark:border-slate-700/50 text-slate-800 dark:text-slate-100 rounded-xl pr-11 pl-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 transition-all font-bold shadow-sm hover:border-slate-300 dark:hover:border-slate-600 disabled:opacity-50"
                    placeholder="أدخل اسم المستخدم"
                  />
                </div>
                {fieldError.username && (
                  <p
                    id="login-username-error"
                    role="alert"
                    className="text-xs font-semibold text-red-600 dark:text-red-400 pr-1"
                  >
                    {fieldError.username}
                  </p>
                )}
              </div>
              {/* Password */}
              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-bold text-slate-600 dark:text-slate-300 pr-1"
                >
                  كلمة السر
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none">
                    <KeyRound className="h-4 w-4 text-slate-400" />
                  </div>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    autoComplete="current-password"
                    data-testid="password"
                    value={password}
                    aria-invalid={!!fieldError.password}
                    aria-describedby={fieldError.password ? 'login-password-error' : undefined}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setPassword(e.target.value);
                      if (fieldError.password) setFieldError(p => ({ ...p, password: undefined }));
                    }}
                    className="w-full min-h-[52px] text-[15px] bg-slate-50/50 dark:bg-slate-900/50 backdrop-blur-sm border border-slate-200/50 dark:border-slate-700/50 text-slate-800 dark:text-slate-100 rounded-xl pr-11 pl-11 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-900 transition-all font-bold shadow-sm hover:border-slate-300 dark:hover:border-slate-600 disabled:opacity-50"
                    placeholder="أدخل كلمة السر"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(s => !s)}
                    aria-label={showPassword ? 'إخفاء كلمة السر' : 'إظهار كلمة السر'}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 left-0 pl-4 flex items-center text-slate-400 hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors focus:outline-none"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
                {fieldError.password && (
                  <p
                    id="login-password-error"
                    role="alert"
                    className="text-xs font-semibold text-red-600 dark:text-red-400 pr-1"
                  >
                    {fieldError.password}
                  </p>
                )}
              </div>
              {/* Form-level status (network / credentials / lock) */}
              <div aria-live="polite" className="space-y-2">
                {formError && !isLocked && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    {formError}
                  </div>
                )}
                {isLocked && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl px-3 py-2"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    تم تجاوز عدد المحاولات. أعد المحاولة بعد {secondsLeft} ثانية.
                  </div>
                )}
              </div>
              <div className="pt-4">
                <button
                  type="submit"
                  data-testid="login-btn"
                  disabled={submitDisabled}
                  className="w-full min-h-[52px] bg-gradient-to-l from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 dark:from-indigo-500 dark:to-indigo-400 dark:hover:from-indigo-400 dark:hover:to-indigo-300 text-white font-black text-[15px] py-3.5 px-4 rounded-xl shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 dark:shadow-indigo-500/20 flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100"
                >
                  {loading && <Loader2 className="h-5 w-5 animate-spin" />}
                  {loading ? 'جارٍ الدخول...' : isLocked ? `انتظر ${secondsLeft}ث` : 'تسجيل الدخول'}
                </button>
              </div>
            </fieldset>
          </form>
          {!isLocked && !loading && (
            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={() => setIsRecoveryMode(true)}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-500 transition-colors"
              >
                نسيت كلمة السر؟
              </button>
            </div>
          )}
        </div>
      </motion.div>

      {/* Recovery Modal / Overlay */}
      <AnimatePresence>
        {isRecoveryMode && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
            dir="rtl"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-slate-900 rounded-3xl p-8 max-w-md w-full shadow-2xl border border-slate-200 dark:border-slate-800"
            >
              <div className="flex flex-col items-center mb-6">
                <div className="w-16 h-16 rounded-full bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-4">
                  <KeyRound className="w-8 h-8" />
                </div>
                <h3 className="text-2xl font-black text-slate-800 dark:text-white">
                  استرجاع حساب المدير
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-2 text-center">
                  أدخل مفتاح الطوارئ وكلمة السر الجديدة.
                </p>
              </div>

              <form onSubmit={handleRecover} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    مفتاح الطوارئ (Recovery Key)
                  </label>
                  <input
                    type="text"
                    required
                    value={recoveryKey}
                    onChange={e => setRecoveryKey(e.target.value.toUpperCase())}
                    placeholder="REC-XXXX-XXXX"
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 font-mono text-center tracking-widest focus:ring-2 focus:ring-indigo-500"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    كلمة السر الجديدة
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 focus:ring-2 focus:ring-indigo-500"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                    تأكيد كلمة السر
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 focus:ring-2 focus:ring-indigo-500"
                    dir="ltr"
                  />
                </div>

                {formError && (
                  <div className="text-xs font-bold text-red-600 bg-red-50 p-3 rounded-lg text-center">
                    {formError}
                  </div>
                )}

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecoveryMode(false);
                      setFormError('');
                    }}
                    className="w-1/3 py-3 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={isRecovering}
                    className="w-2/3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-xl transition-colors flex items-center justify-center gap-2"
                  >
                    {isRecovering && <Loader2 className="w-4 h-4 animate-spin" />}
                    استرجاع الحساب
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
