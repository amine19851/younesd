import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ShoppingCart, KeyRound, User } from 'lucide-react';
import { useAuth } from '../store/auth';
import toast from 'react-hot-toast';
import { resumeBlockedItems } from '../db/outbox';

export default function Login({ onLogin }: { onLogin: () => void }) {
  const { login, loading } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const ok = await login(username.trim(), password);
    if (!ok) {
      toast.error('بيانات الدخول غير صحيحة');
    } else {
      await resumeBlockedItems();
      onLogin();
    }
  }

  return (
    <div
      className="h-screen w-full bg-slate-50 flex items-center justify-center p-4 relative overflow-hidden"
      dir="rtl"
    >
      {/* دوائر الإضاءة الخلفية (Liquid Orbs) */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] rounded-full bg-indigo-500/20 blur-[100px] pointer-events-none transform-gpu" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] rounded-full bg-emerald-500/20 blur-[100px] pointer-events-none transform-gpu" />

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="w-full max-w-sm z-10"
      >
        <div className="bg-white/80 backdrop-blur-2xl border border-white rounded-3xl px-8 py-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <div className="flex flex-col items-center mb-8">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-500 to-emerald-400 p-0.5 mb-4 shadow-lg shadow-indigo-500/20">
              <div className="w-full h-full bg-white rounded-[14px] flex items-center justify-center">
                <ShoppingCart className="w-8 h-8 text-indigo-600" />
              </div>
            </div>
            <h1 className="text-3xl font-black text-slate-800 mb-1 tracking-tight">YOUNES POS</h1>
            <p className="text-slate-500 text-xs font-semibold">بوابة الدخول لنظام إدارة الموارد</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 pl-1">اسم المستخدم</label>
              <div className="relative">
                <div className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none">
                  <User className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="text"
                  data-testid="username"
                  value={username}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUsername(e.target.value)}
                  className="w-full text-sm bg-white border border-slate-200 text-slate-800 rounded-xl pr-10 pl-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all uppercase font-bold shadow-sm"
                  placeholder="أدخل اسم المستخدم"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 pl-1">كلمة المرور</label>
              <div className="relative">
                <div className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none">
                  <KeyRound className="h-4 w-4 text-slate-400" />
                </div>
                <input
                  type="password"
                  data-testid="password"
                  value={password}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
                  className="w-full text-sm bg-white border border-slate-200 text-slate-800 rounded-xl pr-10 pl-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all font-bold shadow-sm"
                  placeholder="أدخل كلمة المرور"
                />
              </div>
            </div>

            <div className="pt-4">
              <button
                type="submit"
                data-testid="login-btn"
                disabled={loading}
                className="w-full text-sm bg-slate-900 hover:bg-slate-800 text-white font-black py-3.5 px-4 rounded-xl shadow-md flex items-center justify-center gap-2 transition-all active:scale-95 disabled:opacity-50"
              >
                <span>{loading ? 'جاري التحقق...' : 'تسجيل الدخول'}</span>
              </button>
            </div>
          </form>
        </div>
      </motion.div>
    </div>
  );
}
