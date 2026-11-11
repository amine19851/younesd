import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { KeyRound, AlertCircle, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useStore } from '../store/useStore';
import { API_BASE } from '../api/client';
import {
  extractDigitFromKeyEvent,
  isSubmitKeyEvent,
  isDeleteKeyEvent,
} from '../shared/utils/normalizeArabic';

export default function ChangePinScreen({
  initialCurrentPin,
  onSuccess,
}: {
  initialCurrentPin?: string;
  onSuccess: () => void;
}) {
  const [currentPin, setCurrentPin] = useState(initialCurrentPin || '');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // direct: skips currentPin (step 1 -> 2), full: asks for currentPin first (step 0 -> 1 -> 2)
  const [mode, setMode] = useState<'direct' | 'full'>(initialCurrentPin ? 'direct' : 'full');
  // 0: currentPin, 1: newPin, 2: confirmPin
  const [step, setStep] = useState(initialCurrentPin ? 1 : 0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // If initialCurrentPin prop arrives asynchronously (e.g. was empty on mount), transition smoothly to direct mode
  const prevInitialPinRef = React.useRef(initialCurrentPin);
  React.useEffect(() => {
    if (initialCurrentPin && initialCurrentPin !== prevInitialPinRef.current && step === 0) {
      prevInitialPinRef.current = initialCurrentPin;
      setCurrentPin(initialCurrentPin);
      setMode('direct');
      setStep(1);
    }
  }, [initialCurrentPin, step]);

  const submittingRef = React.useRef(false);

  // Instead of useStore we use fetch directly since we already have the cookie
  const handleChangePin = React.useCallback(
    async (finalConfirmPin: string) => {
      if (submittingRef.current) return;
      if (newPin !== finalConfirmPin) {
        setError('الرمز السري الجديد غير متطابق');
        setStep(1);
        setNewPin('');
        setConfirmPin('');
        return;
      }

      submittingRef.current = true;
      setLoading(true);
      setError('');

      try {
        const res = await fetch(`${API_BASE}/api/auth/change-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ currentPin, newPin }),
        });

        const body = (await res.json().catch(() => ({}))) as {
          code?: string;
          retryAfterMs?: number;
        };
        if (res.status === 401) {
          toast.error('انتهت الجلسة. سجّل الدخول من جديد');
          await useStore.getState().logout();
          return;
        }
        if (!res.ok) {
          if (body.code === 'TOO_MANY_ATTEMPTS') {
            const secs = Math.ceil((body.retryAfterMs || 0) / 1000);
            setError(`محاولات كثيرة. حاول بعد ${secs} ثانية`);
            setMode('full');
            setStep(0);
            setCurrentPin('');
            setNewPin('');
            setConfirmPin('');
          } else if (body.code === 'INVALID_PIN') {
            setError('الرمز السري الحالي غير صحيح. يرجى إدخال رمز الدخول مجدداً');
            try {
              sessionStorage.removeItem('current_pin_temp');
            } catch {
              // ignore
            }
            setMode('full');
            setStep(0);
            setCurrentPin('');
            setNewPin('');
            setConfirmPin('');
          } else if (body.code === 'PIN_TOO_WEAK') {
            setError('الرمز ضعيف جداً (متكرر أو متسلسل)');
            setStep(1);
            setNewPin('');
            setConfirmPin('');
          } else if (body.code === 'PIN_UNCHANGED') {
            setError('يجب أن يختلف الرمز الجديد عن القديم');
            setStep(1);
            setNewPin('');
            setConfirmPin('');
          } else if (body.code === 'PIN_TOO_SHORT') {
            setError('الرمز قصير جداً');
            setStep(1);
            setNewPin('');
            setConfirmPin('');
          } else if (body.code === 'PIN_INVALID_FORMAT') {
            setError('تنسيق الرمز غير صالح');
            setStep(1);
            setNewPin('');
            setConfirmPin('');
          } else if (body.code === 'STALE_CREDENTIALS') {
            setError('تغيّر الرمز أثناء العملية. أعد المحاولة من البداية');
            setMode('full');
            setStep(0);
            setCurrentPin('');
            setNewPin('');
            setConfirmPin('');
          } else {
            setError('حدث خطأ أثناء تغيير الرمز السري');
            setMode('full');
            setStep(0);
            setCurrentPin('');
            setNewPin('');
            setConfirmPin('');
          }
        } else {
          toast.success('تم تغيير الرمز السري بنجاح');
          try {
            sessionStorage.removeItem('current_pin_temp');
          } catch {
            // ignore
          }

          // Update local state to remove the block
          const currentUser = useStore.getState().currentUser;
          if (currentUser) {
            useStore.setState({ currentUser: { ...currentUser, mustChangeCredentials: false } });
          }

          onSuccess();
        }
      } catch {
        setError('حدث خطأ في الاتصال');
      } finally {
        submittingRef.current = false;
        setLoading(false);
      }
    },
    [currentPin, newPin, onSuccess]
  );

  const handleBack = React.useCallback(() => {
    setError('');
    if (step === 2) {
      setStep(1);
      setConfirmPin('');
    } else if (step === 1 && mode === 'full') {
      setStep(0);
      setNewPin('');
    }
  }, [step, mode]);

  const handleDelete = React.useCallback(() => {
    if (step === 0) setCurrentPin(prev => prev.slice(0, -1));
    else if (step === 1) setNewPin(prev => prev.slice(0, -1));
    else if (step === 2) setConfirmPin(prev => prev.slice(0, -1));
  }, [step]);

  const handleNumpad = React.useCallback(
    (num: string) => {
      setError('');
      if (step === 0) {
        setCurrentPin(prev => (prev.length < 12 ? prev + num : prev));
      } else if (step === 1) {
        setNewPin(prev => (prev.length < 12 ? prev + num : prev));
      } else if (step === 2) {
        setConfirmPin(prev => (prev.length < 12 ? prev + num : prev));
      }
    },
    [step]
  );

  const handleNext = React.useCallback(() => {
    setError('');
    if (step === 0) {
      if (currentPin.length < 4) {
        setError('الرمز السري الحالي يجب أن يتكون من 4 أرقام على الأقل');
        return;
      }
      setStep(1);
    } else if (step === 1) {
      if (newPin.length < 6) {
        setError('الرمز السري الجديد يجب أن يتكون من 6 أرقام على الأقل');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (confirmPin.length < 6) {
        setError('تأكيد الرمز السري يجب أن يتكون من 6 أرقام على الأقل');
        return;
      }
      handleChangePin(confirmPin);
    }
  }, [step, currentPin, newPin, confirmPin, handleChangePin]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (loading) return;

      const digit = extractDigitFromKeyEvent(e);
      if (digit !== null) {
        e.preventDefault();
        handleNumpad(digit);
      } else if (isDeleteKeyEvent(e)) {
        e.preventDefault();
        handleDelete();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (step > (mode === 'direct' ? 1 : 0)) {
          handleBack();
        } else {
          handleDelete();
        }
      } else if (isSubmitKeyEvent(e)) {
        e.preventDefault();
        handleNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleDelete, handleNext, handleNumpad, handleBack, loading, step, mode]);

  const getCurrentValue = () => {
    if (step === 0) return currentPin;
    if (step === 1) return newPin;
    return confirmPin;
  };

  const totalSteps = mode === 'direct' ? 2 : 3;
  const currentStepNum = mode === 'direct' ? step : step + 1;

  const getTitle = () => {
    if (step === 0) return 'أدخل الرمز السري الحالي';
    if (step === 1) return 'أدخل الرمز السري الجديد';
    return 'تأكيد الرمز السري الجديد';
  };

  const getSubtitle = () => {
    if (step === 0) return 'أدخل رمز الدخول الحالي (المؤقت الذي سجلت به للدخول)';
    if (step === 1) return 'اختر رمزاً جديداً قوياً من 6 إلى 12 رقماً (تجنب 123456 أو 111111)';
    return 'أعد إدخال نفس الرمز الجديد للتأكيد ومتابعة استخدام النظام';
  };

  return (
    <div
      className="h-[100dvh] w-full bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 relative overflow-hidden"
      dir="rtl"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md bg-white dark:bg-slate-900 backdrop-blur-2xl border border-white dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden p-8 relative"
      >
        <div className="flex flex-col items-center mb-6 text-center">
          <div className="w-16 h-16 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-4">
            <KeyRound className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-slate-800 dark:text-slate-100">
            تغيير الرمز السري
          </h2>
          <p className="text-sm font-medium text-slate-500 mt-2">{getSubtitle()}</p>
        </div>

        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 rounded-full text-xs font-bold mb-3">
            <span>
              الخطوة {currentStepNum} من {totalSteps}
            </span>
          </div>
          <h3 className="text-lg font-bold text-indigo-600 dark:text-indigo-400 mb-4">
            {getTitle()}
          </h3>
          <motion.div
            animate={error ? { x: [-8, 8, -6, 6, -3, 3, 0] } : {}}
            transition={{ duration: 0.35 }}
            className="flex justify-center gap-3 mb-4 flex-wrap"
          >
            {Array.from({
              length: Math.max(6, getCurrentValue().length),
            }).map((_, i) => (
              <div
                key={i}
                className={`w-4 h-4 rounded-full transition-all duration-300 ${
                  getCurrentValue().length > i
                    ? 'bg-indigo-600 scale-110 shadow-[0_0_10px_rgba(79,70,229,0.5)]'
                    : 'bg-slate-200 dark:bg-slate-700'
                }`}
              />
            ))}
          </motion.div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-xl text-center text-sm font-bold flex items-center justify-center gap-2">
            <AlertCircle className="w-4 h-4" />
            {error}
          </div>
        )}

        <div className="grid grid-cols-3 gap-3" dir="ltr">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
            <button
              key={num}
              onClick={() => handleNumpad(num.toString())}
              disabled={loading}
              className="h-16 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xl font-bold text-slate-800 dark:text-white hover:bg-indigo-50 active:scale-95 transition-all disabled:opacity-50"
            >
              {num}
            </button>
          ))}
          {step > (mode === 'direct' ? 1 : 0) ? (
            <button
              onClick={handleBack}
              disabled={loading}
              className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
            >
              رجوع
            </button>
          ) : (
            <button
              onClick={() => {
                if (step === 0) setCurrentPin('');
                else if (step === 1) setNewPin('');
                else setConfirmPin('');
              }}
              disabled={loading || getCurrentValue().length === 0}
              className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
            >
              مسح الكل
            </button>
          )}
          <button
            onClick={() => handleNumpad('0')}
            disabled={loading}
            className="h-16 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xl font-bold text-slate-800 dark:text-white hover:bg-indigo-50 active:scale-95 transition-all disabled:opacity-50"
          >
            0
          </button>
          <button
            onClick={handleDelete}
            disabled={loading || getCurrentValue().length === 0}
            className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 hover:text-red-500 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
          >
            مسح
          </button>
        </div>

        <div className="mt-4">
          <button
            type="button"
            onClick={handleNext}
            disabled={
              loading || (step === 0 ? getCurrentValue().length < 4 : getCurrentValue().length < 6)
            }
            className="w-full py-3.5 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-base transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/25"
          >
            {loading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <span>{step === 2 ? 'تأكيد وتغيير الرمز السري' : 'التالي'}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => void useStore.getState().logout()}
            disabled={loading}
            className="w-full mt-3 py-2 text-sm font-semibold text-slate-500 hover:text-red-600 transition-colors disabled:opacity-50"
          >
            تسجيل الخروج
          </button>
        </div>

        {loading && (
          <div className="absolute inset-0 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm flex flex-col items-center justify-center">
            <Loader2 className="w-10 h-10 animate-spin text-indigo-600 mb-2" />
            <span className="font-bold text-indigo-900 dark:text-indigo-100">جاري التحديث...</span>
          </div>
        )}
      </motion.div>
    </div>
  );
}
