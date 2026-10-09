import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { ShoppingCart, User, AlertCircle, Loader2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import toast from 'react-hot-toast';

type UserInfo = { id: number; fullName: string; roleId: number };

export default function PinLogin({ onLogin }: { onLogin: () => void }) {
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [selectedUser, setSelectedUser] = useState<UserInfo | null>(null);
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(true);
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState('');

  const loginWithPin = useStore(s => s.loginWithPin);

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

  useEffect(() => {
    fetch('/api/auth/users')
      .then(res => res.json())
      .then(data => {
        setUsers(data);
        setLoading(false);
      })
      .catch(() => {
        setError('تعذّر جلب قائمة المستخدمين');
        setLoading(false);
      });
  }, []);

  const handleNumpad = (num: string) => {
    if (pin.length < 4) {
      const newPin = pin + num;
      setPin(newPin);
      setError('');
      if (newPin.length === 4 && selectedUser) {
        handleLogin(newPin);
      }
    }
  };

  const handleDelete = () => {
    setPin(prev => prev.slice(0, -1));
  };

  const handleLogin = async (currentPin?: string) => {
    const pinToUse = currentPin || pin;
    if (!selectedUser || pinToUse.length < 4) return;
    setLoggingIn(true);
    setError('');

    try {
      const res = await loginWithPin(selectedUser.id, pinToUse);
      if (res.ok) {
        toast.success('تم تسجيل الدخول بنجاح');
        onLogin();
      } else {
        if (res.code === 'TOO_MANY_ATTEMPTS') {
          const secs = Math.ceil((res.retryAfterMs || 0) / 1000);
          setError(`محاولات كثيرة. حاول بعد ${secs} ثانية`);
        } else {
          setError(res.code === 'INVALID_PIN' ? 'الرمز السري غير صحيح' : 'خطأ في تسجيل الدخول');
        }
        setPin(''); // Reset PIN on error
      }
    } catch {
      setError('حدث خطأ في الاتصال بالخادم');
      setPin('');
    } finally {
      setLoggingIn(false);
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
            ) : (
              users.map(u => (
                <button
                  key={u.id}
                  onClick={() => {
                    setSelectedUser(u);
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
                    <div className="text-xs font-semibold opacity-70">المستخدم {u.id}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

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
                <p className="text-sm text-slate-500">أدخل الرمز السري (4 أرقام)</p>
              </div>

              <div className="flex justify-center gap-4 mb-8">
                {[0, 1, 2, 3].map(i => (
                  <div
                    key={i}
                    className={`w-5 h-5 rounded-full transition-all duration-300 ${
                      pin.length > i
                        ? 'bg-indigo-600 scale-110 shadow-[0_0_10px_rgba(79,70,229,0.5)]'
                        : 'bg-slate-200 dark:bg-slate-700'
                    }`}
                  />
                ))}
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
                    disabled={loggingIn}
                    className="h-16 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xl font-bold text-slate-800 dark:text-white hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:border-indigo-300 hover:text-indigo-600 active:scale-95 transition-all disabled:opacity-50"
                  >
                    {num}
                  </button>
                ))}
                <button
                  onClick={() => setSelectedUser(null)}
                  disabled={loggingIn}
                  className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  onClick={() => handleNumpad('0')}
                  disabled={loggingIn}
                  className="h-16 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-2xl font-bold text-slate-800 dark:text-white hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-600 active:scale-95 transition-all disabled:opacity-50"
                >
                  0
                </button>
                <button
                  onClick={handleDelete}
                  disabled={loggingIn || pin.length === 0}
                  className="h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 hover:text-red-500 active:scale-95 transition-all flex items-center justify-center disabled:opacity-50"
                >
                  مسح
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
    </div>
  );
}
