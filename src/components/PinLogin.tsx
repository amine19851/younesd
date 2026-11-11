import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShoppingCart,
  User,
  AlertCircle,
  Loader2,
  KeyRound,
  ShieldAlert,
  ArrowRight,
} from 'lucide-react';
import { useStore } from '../store/useStore';
import { API_BASE } from '../api/client';
import toast from 'react-hot-toast';
import {
  extractDigitFromKeyEvent,
  isSubmitKeyEvent,
  isDeleteKeyEvent,
  normalizeArabicNumerals,
} from '../shared/utils/normalizeArabic';

type UserInfo = { id: number; fullName: string };
type OwnerInfo = { id: number; fullName: string };

/**
 * أقل طول مقبول عند الدخول: 4 لأن الخادم يقبل الرموز القديمة (4–5 أرقام)
 * ويُجبر صاحبها على تغييرها بعد الدخول (auth.service.js). السياسة الجديدة 6–12
 * تُفرض عند إنشاء/تغيير الرمز فقط، لا عند الدخول، حتى لا تُحبس الحسابات الحالية.
 */
const LOGIN_MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 12;

function loginErrorMessage(code?: string): string {
  switch (code) {
    case 'INVALID_PIN':
      return 'الرمز السري غير صحيح';
    case 'USER_INACTIVE':
    case 'USER_NOT_FOUND':
      return 'هذا الحساب غير متاح. تواصل مع المالك';
    case 'NO_ACTIVE_OWNER':
    case 'MULTIPLE_OWNERS':
      return 'تعذّر تحديد حساب المالك. يرجى مراجعة إعدادات الحسابات';
    case 'UNAUTHENTICATED':
      return 'انتهت الجلسة. حاول مرة أخرى';
    default:
      return 'خطأ في تسجيل الدخول';
  }
}

export default function PinLogin({ onLogin }: { onLogin: (pin?: string) => void }) {
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [owner, setOwner] = useState<OwnerInfo | null>(null);
  const [selectedUser, setSelectedUser] = useState<UserInfo | null>(null);
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState('');
  const [lockUntil, setLockUntil] = useState<number | null>(null);

  // Recovery modal state
  const [showRecovery, setShowRecovery] = useState(false);
  const showRecoveryRef = useRef(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoveryPin, setRecoveryPin] = useState('');
  const [recoveryConfirmPin, setRecoveryConfirmPin] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [recoveryLoading, setRecoveryLoading] = useState(false);

  const loginWithPin = useStore(s => s.loginWithPin);
  const loginOwner = useStore(s => s.loginOwner);
  const recoverOwner = useStore(s => s.recoverOwner);

  const pinRef = useRef('');
  const loggingInRef = useRef(false);
  const isLockedRef = useRef(false);
  const selectedUserRef = useRef<UserInfo | null>(null);

  const isLocked = lockUntil !== null;

  useEffect(() => {
    pinRef.current = pin;
  }, [pin]);

  useEffect(() => {
    loggingInRef.current = loggingIn;
  }, [loggingIn]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  useEffect(() => {
    selectedUserRef.current = selectedUser;
  }, [selectedUser]);

  useEffect(() => {
    showRecoveryRef.current = showRecovery;
  }, [showRecovery]);

  // عرض رسالة انتهاء الجلسة بسبب الخمول إن وُجدت
  useEffect(() => {
    const reason = sessionStorage.getItem('logout_reason');
    if (reason === 'idle') {
      sessionStorage.removeItem('logout_reason');
      toast('انتهت جلستك تلقائياً بسبب عدم النشاط. يرجى تسجيل الدخول من جديد.', {
        icon: '⏱️',
        duration: 6000,
      });
    }
  }, []);

  // جلب معلومات المالك وقائمة المستخدمين
  useEffect(() => {
    let mounted = true;

    const fetchOwnerAndUsers = async () => {
      try {
        const [usersRes, ownerRes] = await Promise.all([
          fetch(`${API_BASE}/api/auth/users`).catch(() => null),
          fetch(`${API_BASE}/api/auth/owner`).catch(() => null),
        ]);

        if (!mounted) return;

        let usersList: UserInfo[] | null = null;
        if (usersRes && usersRes.ok) {
          const data = await usersRes.json().catch(() => null);
          if (Array.isArray(data)) usersList = data;
        }

        let ownerInfo: OwnerInfo | null = null;
        if (ownerRes && ownerRes.ok) {
          const ownerData = await ownerRes.json().catch(() => null);
          if (ownerData && ownerData.ok && ownerData.owner) ownerInfo = ownerData.owner;
        }

        if (!mounted) return;

        // فشل جلب القائمة مع نجاح جلب المالك: يبقى الدخول ممكناً للمالك بدل شاشة فارغة مضلّلة
        if (!usersList && ownerInfo) {
          usersList = [{ id: ownerInfo.id, fullName: ownerInfo.fullName }];
        }

        if (!usersList) {
          setLoadError(true);
          setLoading(false);
          return;
        }

        setUsers(usersList);
        if (ownerInfo) {
          setOwner(ownerInfo);
          // Direct owner PIN entry without account selection
          setSelectedUser(prev => prev || ownerInfo);
        }

        setLoading(false);
      } catch {
        if (!mounted) return;
        setLoadError(true);
        setLoading(false);
      }
    };

    fetchOwnerAndUsers();

    return () => {
      mounted = false;
    };
  }, [retryCount]);

  const handleRetry = () => {
    setLoading(true);
    setLoadError(false);
    setRetryCount(c => c + 1);
  };

  // عداد الحظر عند تجاوز عدد المحاولات المسموح بها (429)
  useEffect(() => {
    if (!lockUntil) return;

    const tick = () => {
      const diffMs = lockUntil - Date.now();
      if (diffMs <= 0) {
        setLockUntil(null);
        setError('');
      } else {
        const secs = Math.ceil(diffMs / 1000);
        setError(`محاولات كثيرة. حاول بعد ${secs} ثانية`);
      }
    };

    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [lockUntil]);

  const handleLogin = useCallback(
    async (currentPin?: string) => {
      const user = selectedUserRef.current;
      const pinToUse = currentPin || pinRef.current;
      if (!user || loggingInRef.current || isLockedRef.current) return;
      if (pinToUse.length < LOGIN_MIN_PIN_LENGTH) {
        setError(`الرمز السري يتكون من ${LOGIN_MIN_PIN_LENGTH} أرقام على الأقل`);
        return;
      }

      loggingInRef.current = true;
      setLoggingIn(true);
      setError('');

      try {
        let res: { ok: boolean; code?: string; retryAfterMs?: number };
        if (owner && user.id === owner.id && loginOwner) {
          res = await loginOwner(pinToUse);
        } else {
          res = await loginWithPin(user.id, pinToUse);
        }

        if (res.ok) {
          toast.success('تم تسجيل الدخول بنجاح');
          try {
            sessionStorage.setItem('current_pin_temp', pinToUse);
          } catch {
            // ignore storage errors
          }
          onLogin(pinToUse);
        } else {
          if (res.code === 'TOO_MANY_ATTEMPTS') {
            const retryMs = res.retryAfterMs || 0;
            const until = Date.now() + retryMs;
            setLockUntil(until);
            const secs = Math.max(1, Math.ceil(retryMs / 1000));
            setError(`محاولات كثيرة. حاول بعد ${secs} ثانية`);
          } else {
            setError(loginErrorMessage(res.code));
          }
          pinRef.current = '';
          setPin('');
        }
      } catch {
        setError('حدث خطأ في الاتصال بالخادم');
        pinRef.current = '';
        setPin('');
      } finally {
        loggingInRef.current = false;
        setLoggingIn(false);
      }
    },
    [loginWithPin, loginOwner, owner, onLogin]
  );

  const handleNumpad = useCallback((num: string) => {
    if (loggingInRef.current || isLockedRef.current || !selectedUserRef.current) return;
    if (pinRef.current.length >= MAX_PIN_LENGTH) return;

    const newPin = pinRef.current + num;
    pinRef.current = newPin;
    setPin(newPin);
    setError('');
  }, []);

  const handleDelete = useCallback(() => {
    if (loggingInRef.current || isLockedRef.current) return;
    const nextPin = pinRef.current.slice(0, -1);
    pinRef.current = nextPin;
    setPin(nextPin);
  }, []);

  const handleCancel = useCallback(() => {
    if (loggingInRef.current) return;
    // إذا كان هناك أكثر من مستخدم نلغي التحديد، وإلا نفرغ الرمز فقط
    if (users.length > 1) {
      setSelectedUser(null);
    }
    pinRef.current = '';
    setPin('');
    setError('');
  }, [users.length]);

  // دعم لوحة المفاتيح
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (showRecoveryRef.current) {
          setShowRecovery(false);
          return;
        }
        handleCancel();
        return;
      }
      if (showRecoveryRef.current) return;
      if (!selectedUser || loggingIn || isLocked) return;

      const digit = extractDigitFromKeyEvent(e);
      if (digit !== null) {
        e.preventDefault();
        handleNumpad(digit);
      } else if (isDeleteKeyEvent(e)) {
        e.preventDefault();
        handleDelete();
      } else if (isSubmitKeyEvent(e)) {
        e.preventDefault();
        handleLogin();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    selectedUser,
    loggingIn,
    isLocked,
    showRecovery,
    handleNumpad,
    handleDelete,
    handleCancel,
    handleLogin,
  ]);

  // دعم لصق الرمز السري من الحافظة
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (showRecovery || !selectedUserRef.current || loggingInRef.current || isLockedRef.current)
        return;
      const text = e.clipboardData?.getData('text') || '';
      const normalized = normalizeArabicNumerals(text);
      const digits = normalized.replace(/\D/g, '').slice(0, MAX_PIN_LENGTH);
      if (digits.length >= LOGIN_MIN_PIN_LENGTH) {
        e.preventDefault();
        pinRef.current = digits;
        setPin(digits);
        setError('');
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [showRecovery]);

  // معالجة استعادة الرمز السري للمالك
  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError('');

    const cleanCode = recoveryCode.trim().toUpperCase();
    if (!cleanCode) {
      setRecoveryError('يرجى إدخال رمز الاستعادة');
      return;
    }
    if (recoveryPin.length < 6 || recoveryPin.length > 12 || !/^\d{6,12}$/.test(recoveryPin)) {
      setRecoveryError('الرمز السري الجديد يجب أن يتكون من 6 إلى 12 رقماً');
      return;
    }
    if (recoveryPin !== recoveryConfirmPin) {
      setRecoveryError('الرمز السري الجديد غير متطابق');
      return;
    }

    setRecoveryLoading(true);
    try {
      let res: { ok: boolean; code?: string; retryAfterMs?: number };
      if (recoverOwner) {
        res = await recoverOwner(cleanCode, recoveryPin);
      } else {
        const rawRes = await fetch(`${API_BASE}/api/auth/recovery/recover`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ recoveryCode: recoveryCode.trim(), newPin: recoveryPin }),
        });
        const body = await rawRes.json();
        res = rawRes.ok
          ? { ok: true }
          : { ok: false, code: body.code, retryAfterMs: body.retryAfterMs };
      }

      if (res.ok) {
        toast.success('تمت استعادة رمز المالك بنجاح!');
        setShowRecovery(false);
        try {
          sessionStorage.setItem('current_pin_temp', recoveryPin);
        } catch {
          // ignore storage errors
        }
        onLogin(recoveryPin);
      } else {
        if (res.code === 'TOO_MANY_ATTEMPTS') {
          const secs = Math.ceil((res.retryAfterMs || 0) / 1000);
          setRecoveryError(`محاولات كثيرة. حاول بعد ${secs} ثانية`);
        } else if (res.code === 'INVALID_RECOVERY_CODE') {
          setRecoveryError('رمز الاستعادة غير صالح أو تم استخدامه مسبقاً');
        } else if (res.code === 'NO_RECOVERY_ENROLLED') {
          setRecoveryError('لم يتم تفعيل رمز الاستعادة مسبقاً على هذا النظام');
        } else if (res.code === 'PIN_TOO_WEAK') {
          setRecoveryError('الرمز السري الجديد ضعيف (متكرر أو متسلسل)');
        } else if (res.code === 'PIN_TOO_SHORT' || res.code === 'PIN_INVALID_FORMAT') {
          setRecoveryError('الرمز السري الجديد يجب أن يتكون من 6 إلى 12 رقماً');
        } else if (
          res.code === 'RECOVERY_CONFLICT' ||
          res.code === 'STALE_CREDENTIALS' ||
          res.code === 'OWNER_INELIGIBLE'
        ) {
          setRecoveryError('تغيّرت بيانات الحساب أثناء العملية. أعد المحاولة');
        } else if (res.code === 'NO_ACTIVE_OWNER' || res.code === 'MULTIPLE_OWNERS') {
          setRecoveryError('تعذّر تحديد حساب المالك. يرجى مراجعة إعدادات الحسابات');
        } else {
          setRecoveryError('فشلت عملية الاستعادة. يرجى التأكد من البيانات');
        }
      }
    } catch {
      setRecoveryError('حدث خطأ في الاتصال بالخادم');
    } finally {
      setRecoveryLoading(false);
    }
  };

  return (
    <div
      className="h-[100dvh] w-full bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 relative overflow-hidden"
      dir="rtl"
    >
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] rounded-full bg-indigo-500/20 blur-[100px] pointer-events-none transform-gpu" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] rounded-full bg-emerald-500/20 blur-[100px] pointer-events-none transform-gpu" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-4xl z-10 flex flex-col md:flex-row bg-white/80 dark:bg-slate-900/80 backdrop-blur-2xl border border-white dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden min-h-[550px]"
      >
        {/* Left Side: Brand & User Selection (if multiple) */}
        <div className="w-full md:w-1/2 p-8 border-l border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex flex-col">
          <div className="flex items-center gap-4 mb-8">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-500 to-emerald-400 p-0.5 shadow-lg">
              <div className="w-full h-full bg-white dark:bg-slate-900 rounded-[14px] flex items-center justify-center">
                <ShoppingCart className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
              </div>
            </div>
            <div>
              <h1 className="text-2xl font-black text-slate-800 dark:text-slate-100 tracking-tight">
                YOUNES POS
              </h1>
              <p className="text-slate-500 text-sm font-semibold">نظام إدارة المبيعات</p>
            </div>
          </div>

          <h2 className="text-lg font-bold text-slate-700 dark:text-slate-200 mb-4">
            اختر المستخدم
          </h2>

          <div className="flex-1 overflow-y-auto space-y-3 pr-2">
            {loading ? (
              <div className="flex justify-center py-10">
                <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center justify-center py-10 gap-4 text-center">
                <div className="p-3 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-xl text-sm font-bold flex items-center justify-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>تعذّر جلب قائمة المستخدمين</span>
                </div>
                <button
                  onClick={handleRetry}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold transition-colors"
                >
                  إعادة المحاولة
                </button>
              </div>
            ) : users.length === 0 ? (
              <div className="flex justify-center py-10 text-slate-500 dark:text-slate-400 font-semibold text-sm">
                لا يوجد مستخدمون نشطون
              </div>
            ) : (
              users.map(u => (
                <button
                  key={u.id}
                  onClick={() => {
                    setSelectedUser(u);
                    pinRef.current = '';
                    setPin('');
                    setError('');
                  }}
                  className={`w-full flex items-center gap-4 p-4 rounded-2xl border-2 transition-all ${
                    selectedUser?.id === u.id
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div
                    className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${
                      selectedUser?.id === u.id
                        ? 'bg-indigo-200 dark:bg-indigo-800'
                        : 'bg-slate-200 dark:bg-slate-700'
                    }`}
                  >
                    <User className="w-6 h-6" />
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-lg">{u.fullName}</div>
                    <div className="text-xs font-semibold opacity-70">
                      {owner && u.id === owner.id ? 'المالك (المدير)' : `المستخدم ${u.id}`}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          {/* زر استعادة رمز المالك */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setShowRecovery(true);
                setRecoveryError('');
                setRecoveryCode('');
                setRecoveryPin('');
                setRecoveryConfirmPin('');
              }}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              <span>استعادة رمز المالك (Single-use Code)</span>
            </button>
          </div>
        </div>

        {/* Right Side: PIN Entry or Empty Prompt */}
        <div className="w-full md:w-1/2 p-8 flex flex-col items-center justify-center relative">
          {!selectedUser ? (
            <div className="text-center opacity-50">
              <p className="font-bold text-lg mb-2 text-slate-600 dark:text-slate-400">
                يرجى اختيار المستخدم أولاً
              </p>
            </div>
          ) : (
            <div className="w-full max-w-[280px] mx-auto animate-in fade-in duration-300">
              <div className="text-center mb-6">
                <h3 className="text-xl font-bold text-slate-800 dark:text-white mb-2">
                  أهلاً، {selectedUser.fullName}
                </h3>
                <p className="text-sm text-slate-500">أدخل الرمز السري ثم اضغط دخول</p>
              </div>

              <motion.div
                animate={error ? { x: [-8, 8, -6, 6, -3, 3, 0] } : {}}
                transition={{ duration: 0.35 }}
                className="flex justify-center gap-3 mb-3 flex-wrap"
                role="img"
                aria-label={`تم إدخال ${pin.length} من الأرقام`}
              >
                {Array.from({ length: Math.max(6, pin.length) }).map((_, i) => (
                  <div
                    key={i}
                    className={`w-4 h-4 rounded-full transition-all duration-300 ${
                      pin.length > i
                        ? 'bg-indigo-600 scale-110 shadow-[0_0_10px_rgba(79,70,229,0.5)]'
                        : 'bg-slate-200 dark:bg-slate-700'
                    }`}
                  />
                ))}
              </motion.div>

              <p className="text-center text-xs text-slate-400 dark:text-slate-500 mb-5">
                {owner && selectedUser?.id === owner.id
                  ? 'نسيت الرمز؟ استخدم رمز الاستعادة بالأسفل أو أمر الطرفية CLI.'
                  : 'نسيت الرمز؟ تواصل مع المدير لإعادة ضبطه'}
              </p>

              {error && (
                <div
                  role="alert"
                  className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-xl text-center text-sm font-bold flex items-center justify-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3" dir="ltr">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
                  <button
                    key={num}
                    onClick={() => handleNumpad(num.toString())}
                    disabled={loggingIn || isLocked}
                    className="h-16 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xl font-bold text-slate-800 dark:text-white hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:border-indigo-300 hover:text-indigo-600 active:scale-95 transition-all disabled:opacity-50"
                  >
                    {num}
                  </button>
                ))}
                <button
                  onClick={handleCancel}
                  disabled={loggingIn}
                  className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
                >
                  {users.length > 1 ? 'إلغاء' : 'مسح الكل'}
                </button>
                <button
                  onClick={() => handleNumpad('0')}
                  disabled={loggingIn || isLocked}
                  className="h-16 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xl font-bold text-slate-800 dark:text-white hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-600 active:scale-95 transition-all disabled:opacity-50"
                >
                  0
                </button>
                <button
                  onClick={handleDelete}
                  disabled={loggingIn || isLocked || pin.length === 0}
                  className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 hover:text-red-500 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
                >
                  مسح
                </button>
              </div>

              <div className="mt-4 flex gap-3">
                <button
                  type="button"
                  onClick={() => handleLogin()}
                  disabled={loggingIn || isLocked || pin.length < LOGIN_MIN_PIN_LENGTH}
                  className="w-full py-3.5 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-base transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/25"
                >
                  {loggingIn ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>دخول</span>}
                </button>
              </div>

              {loggingIn && (
                <div className="absolute inset-0 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm flex flex-col items-center justify-center rounded-l-3xl">
                  <Loader2 className="w-10 h-10 animate-spin text-indigo-600 mb-2" />
                  <span className="font-bold text-indigo-900 dark:text-indigo-100">
                    جاري الدخول...
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>

      {/* Owner Recovery Modal */}
      <AnimatePresence>
        {showRecovery && (
          <motion.div
            key="recovery-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-2xl border border-slate-200 dark:border-slate-800"
              dir="rtl"
            >
              <div className="flex items-center gap-3 mb-4">
                <div className="p-3 bg-indigo-50 dark:bg-indigo-950/50 rounded-2xl text-indigo-600 dark:text-indigo-400">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-slate-800 dark:text-white">
                    استعادة رمز المالك
                  </h3>
                  <p className="text-xs text-slate-500">
                    أدخل رمز الاستعادة لمرة واحدة لتعيين رمز PIN جديد
                  </p>
                </div>
              </div>

              {recoveryError && (
                <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-xl text-sm font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{recoveryError}</span>
                </div>
              )}

              <form onSubmit={handleRecoverySubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    رمز الاستعادة (Single-use Code)
                  </label>
                  <input
                    type="text"
                    value={recoveryCode}
                    onChange={e => setRecoveryCode(e.target.value.toUpperCase())}
                    placeholder="REC-XXXX-XXXX-XXXX-XXXX"
                    dir="ltr"
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center tracking-wider text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    disabled={recoveryLoading}
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    الرمز السري الجديد (6 إلى 12 رقماً)
                  </label>
                  <input
                    type="password"
                    maxLength={12}
                    value={recoveryPin}
                    onChange={e =>
                      setRecoveryPin(normalizeArabicNumerals(e.target.value).replace(/\D/g, ''))
                    }
                    placeholder="••••••"
                    dir="ltr"
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center tracking-widest text-lg font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    disabled={recoveryLoading}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    تأكيد الرمز السري الجديد
                  </label>
                  <input
                    type="password"
                    maxLength={12}
                    value={recoveryConfirmPin}
                    onChange={e =>
                      setRecoveryConfirmPin(
                        normalizeArabicNumerals(e.target.value).replace(/\D/g, '')
                      )
                    }
                    placeholder="••••••"
                    dir="ltr"
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center tracking-widest text-lg font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    disabled={recoveryLoading}
                  />
                </div>

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowRecovery(false)}
                    disabled={recoveryLoading}
                    className="flex-1 py-3 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-sm hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={recoveryLoading}
                    className="flex-1 py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm transition-colors flex items-center justify-center gap-2"
                  >
                    {recoveryLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <span>استعادة ودخول</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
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
