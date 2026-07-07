import React, { useState } from 'react';
import { useStore, type AppState, type AppUser } from '../../../store/useStore';
import { hashPassword } from '../../../core/auth/password';
import { Users, Edit2, Trash2 } from 'lucide-react';

import { uuid } from '../../../lib/uuid';
import { notify } from '../../../shared/notify';

type UserFormData = Pick<AppUser, 'username' | 'pin' | 'name' | 'role'> & {
  password?: string;
};

export default function UsersTab() {
  const users = useStore((state: AppState) => state.users);
  const setUsers = useStore((state: AppState) => state.setUsers);

  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [formData, setFormData] = useState<UserFormData>({
    name: '',
    username: '',
    pin: '',
    password: '',
    role: 'cashier',
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.username || !formData.pin || !formData.name) {
      notify.warning('الرجاء ملء جميع الحقول المطلوبة.');
      return;
    }

    let finalPin = formData.pin;
    if (finalPin && !finalPin.startsWith('$2')) {
      finalPin = hashPassword(finalPin);
    }

    let finalPassword = formData.password;
    if (finalPassword && !finalPassword.startsWith('$2')) {
      finalPassword = hashPassword(finalPassword);
    }

    if (editingUser) {
      setUsers(
        users.map((u: AppUser) =>
          u.id === editingUser.id
            ? ({ ...u, ...formData, pin: finalPin, password: finalPassword } as AppUser)
            : u
        )
      );
    } else {
      const newUser: AppUser = {
        id: `tmp_${uuid()}`,
        username: formData.username,
        name: formData.name,
        pin: finalPin,
        password: finalPassword,
        role: formData.role,
      };
      setUsers([...users, newUser]);
    }

    setEditingUser(null);
    setFormData({ name: '', username: '', pin: '', password: '', role: 'cashier' });
  };

  const handleDelete = (id: string) => {
    if (users.length <= 1) {
      notify.error('لا يمكن حذف آخر مستخدم في النظام!');
      return;
    }
    if (confirm('هل أنت متأكد من حذف هذا المستخدم؟')) {
      setUsers(users.filter((u: AppUser) => u.id !== id));
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex gap-4 items-start bg-gradient-to-br from-indigo-50 to-blue-50/50 p-6 rounded-3xl border border-indigo-100/60">
        <div className="p-3 bg-white rounded-2xl shadow-sm shadow-indigo-100">
          <Users className="w-8 h-8 text-indigo-600" />
        </div>
        <div>
          <h3 className="text-xl font-black text-indigo-950 mb-1">إدارة الموظفين والصلاحيات</h3>
          <p className="text-sm font-semibold text-indigo-800/80 leading-relaxed">
            يمكنك إضافة الكاشيرات أو المدراء، تعيين رموز الدخول، وتحديد الصلاحيات المتاحة لكل موظف.
            المدراء لديهم وصول كامل، بينما تقتصر صلاحيات الكاشير على واجهة البيع.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* نموذج الإضافة/التعديل */}
        <div className="md:col-span-1 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm space-y-4">
          <h4 className="font-bold text-slate-800 mb-4">
            {editingUser ? 'تعديل بيانات الموظف' : 'إضافة موظف جديد'}
          </h4>

          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">الاسم الكامل</label>
              <input
                type="text"
                value={formData.name || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold"
                placeholder="مثال: يونس خالد"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                اسم المستخدم (للدخول)
              </label>
              <input
                type="text"
                value={formData.username || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setFormData({ ...formData, username: e.target.value.toUpperCase() })
                }
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold uppercase"
                placeholder="CASHIER1"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                الرمز السريع (PIN)
              </label>
              <input
                type="text"
                value={formData.pin || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setFormData({ ...formData, pin: e.target.value })
                }
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-black tracking-widest text-center"
                placeholder="123456"
                maxLength={6}
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                كلمة المرور العادية (اختياري)
              </label>
              <input
                type="text"
                value={formData.password || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setFormData({ ...formData, password: e.target.value })
                }
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold"
                placeholder="010203"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                الصلاحية (الرتبة)
              </label>
              <select
                value={formData.role || 'cashier'}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                  setFormData({
                    ...formData,
                    role: e.target.value === 'admin' ? 'admin' : 'cashier',
                  })
                }
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/50 outline-none text-sm font-bold"
              >
                <option value="cashier">كاشير (مبيعات فقط)</option>
                <option value="admin">مدير النظام (تحكم كامل)</option>
              </select>
            </div>
            <div className="pt-2">
              <button
                type="submit"
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-xl transition-all shadow-md"
              >
                {editingUser ? 'حفظ التغييرات' : 'إضافة الموظف'}
              </button>
              {editingUser && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingUser(null);
                    setFormData({ name: '', username: '', pin: '', password: '', role: 'cashier' });
                  }}
                  className="w-full mt-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold py-3 rounded-xl transition-all"
                >
                  إلغاء التعديل
                </button>
              )}
            </div>
          </form>
        </div>

        {/* قائمة المستخدمين */}
        <div className="md:col-span-2 bg-white border border-slate-200/60 p-6 rounded-3xl shadow-sm">
          <h4 className="font-bold text-slate-800 mb-4 flex justify-between items-center">
            <span>الموظفون المسجلون</span>
            <span className="bg-indigo-100 text-indigo-700 py-1 px-3 rounded-full text-xs">
              {users.length} مستخدم
            </span>
          </h4>

          <div className="space-y-3">
            {users.map((user: AppUser) => (
              <div
                key={user.id}
                className="flex items-center justify-between p-4 bg-slate-50 border border-slate-100 rounded-2xl hover:border-indigo-100 transition-all"
              >
                <div className="flex items-center gap-4">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center font-black text-lg ${
                      user.role === 'admin'
                        ? 'bg-amber-100 text-amber-700'
                        : 'bg-blue-100 text-blue-700'
                    }`}
                  >
                    {user.name.charAt(0)}
                  </div>
                  <div>
                    <h5 className="font-bold text-slate-800">{user.name}</h5>
                    <div className="flex gap-2 items-center mt-1">
                      <span className="text-xs font-bold text-slate-500 bg-slate-200/50 px-2 py-0.5 rounded-md">
                        {user.username}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          user.role === 'admin'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {user.role === 'admin' ? 'مدير' : 'كاشير'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setEditingUser(user);
                      setFormData({
                        name: user.name,
                        username: user.username,
                        pin: user.pin,
                        password: user.password || '',
                        role: user.role,
                      });
                    }}
                    className="p-2.5 bg-white border border-slate-200 text-indigo-600 hover:bg-indigo-50 rounded-xl transition-all"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(user.id)}
                    className="p-2.5 bg-white border border-slate-200 text-rose-600 hover:bg-rose-50 rounded-xl transition-all"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
