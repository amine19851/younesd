import React, { useState, useEffect } from 'react';
import { UsersAPI } from '../../../api/client';
import { Shield, KeyRound, UserX, UserCheck, Trash2, Edit2, Plus, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../../store/auth';

type AppUser = {
  id: number;
  username: string;
  display_name: string;
  role: string;
  status: string;
  must_change_password: number;
};

export default function UsersTab() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    id: 0,
    username: '',
    password: '',
    display_name: '',
    role: 'cashier',
  });

  const loadUsers = async () => {
    try {
      setLoading(true);
      const data = (await UsersAPI.getAll()) as AppUser[];
      setUsers(data);
    } catch {
      toast.error('فشل في جلب المستخدمين');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadUsers();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.username || (!formData.id && !formData.password)) {
      toast.error('يرجى ملء الحقول الإجبارية');
      return;
    }

    try {
      if (formData.id) {
        // Edit
        await UsersAPI.update(formData.id, {
          display_name: formData.display_name,
          role: formData.role,
        });
        toast.success('تم التحديث بنجاح');
      } else {
        // Create
        await UsersAPI.create({
          username: formData.username,
          password: formData.password,
          display_name: formData.display_name,
          role: formData.role,
        });
        toast.success('تمت الإضافة بنجاح');
      }
      setShowForm(false);
      loadUsers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'فشل في حفظ البيانات');
    }
  };

  const handleResetPassword = async (u: AppUser) => {
    const p = prompt(
      `أدخل كلمة السر الجديدة للمستخدم (${u.username}):\n(سيُطلب منه تغييرها عند الدخول)`
    );
    if (!p) return;
    if (p.length < 8) {
      toast.error('كلمة السر يجب أن تكون 8 أحرف على الأقل');
      return;
    }
    try {
      await UsersAPI.update(u.id, {
        new_password: p,
        force_password_change: true,
      });
      toast.success('تم تعيين كلمة السر وإجبار المستخدم على التغيير');
      loadUsers();
    } catch {
      toast.error('فشل إعادة التعيين');
    }
  };

  const handleToggleStatus = async (u: AppUser) => {
    if (u.username === 'admin') {
      toast.error('لا يمكن تعطيل حساب المدير الرئيسي');
      return;
    }
    const newStatus = u.status === 'active' ? 'inactive' : 'active';
    try {
      await UsersAPI.update(u.id, { status: newStatus });
      toast.success(`تم ${newStatus === 'active' ? 'تفعيل' : 'تعطيل'} الحساب`);
      loadUsers();
    } catch {
      toast.error('فشل تغيير حالة الحساب');
    }
  };

  const handleDelete = async (u: AppUser) => {
    if (u.username === 'admin') return toast.error('لا يمكن حذف المدير الرئيسي');
    if (u.id === currentUser?.id) return toast.error('لا يمكنك حذف حسابك الشخصي');
    if (!window.confirm(`هل أنت متأكد من حذف المستخدم ${u.username} نهائياً؟`)) return;

    try {
      await UsersAPI.delete(u.id);
      toast.success('تم حذف المستخدم');
      loadUsers();
    } catch {
      toast.error('فشل في حذف الحساب');
    }
  };

  const openEdit = (u: AppUser) => {
    setFormData({
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      role: u.role,
      password: '',
    });
    setShowForm(true);
  };

  const openCreate = () => {
    setFormData({
      id: 0,
      username: '',
      password: '',
      display_name: '',
      role: 'cashier',
    });
    setShowForm(true);
  };

  const handleGenerateRecoveryKey = async () => {
    if (!window.confirm('هل أنت متأكد؟ توليد مفتاح جديد سيلغي أي مفتاح استرجاع قديم.')) return;
    try {
      const res = await UsersAPI.generateRecoveryKey();
      if (res.success && res.recoveryKey) {
        setRecoveryKey(res.recoveryKey);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'فشل توليد المفتاح');
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Shield className="w-6 h-6 text-indigo-600" />
            إدارة المستخدمين والصلاحيات
          </h2>
          <p className="text-slate-500 text-sm mt-1">
            إضافة كاشير، تعطيل حسابات، وإعادة تعيين كلمات المرور.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {currentUser?.role === 'admin' && (
            <button
              onClick={handleGenerateRecoveryKey}
              className="bg-amber-100 hover:bg-amber-200 text-amber-700 px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              مفتاح استرجاع الطوارئ
            </button>
          )}
          <button
            onClick={openCreate}
            className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors"
          >
            <Plus className="w-4 h-4" />
            مستخدم جديد
          </button>
        </div>
      </div>

      {showForm && (
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h3 className="font-bold text-slate-700 mb-4">
            {formData.id ? 'تعديل بيانات المستخدم' : 'إضافة مستخدم جديد'}
          </h3>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">
                اسم الدخول (Username) *
              </label>
              <input
                type="text"
                required
                disabled={!!formData.id}
                value={formData.username}
                onChange={e =>
                  setFormData({
                    ...formData,
                    username: e.target.value.toLowerCase().replace(/\s/g, ''),
                  })
                }
                className="w-full border border-slate-200 rounded-xl px-4 py-2 focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100"
                dir="ltr"
              />
            </div>
            {!formData.id && (
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">
                  كلمة السر المؤقتة *
                </label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={formData.password}
                  onChange={e => setFormData({ ...formData, password: e.target.value })}
                  className="w-full border border-slate-200 rounded-xl px-4 py-2 focus:ring-2 focus:ring-indigo-500"
                  dir="ltr"
                  placeholder="8 أحرف على الأقل"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">
                الاسم الكامل الظاهر
              </label>
              <input
                type="text"
                required
                value={formData.display_name}
                onChange={e => setFormData({ ...formData, display_name: e.target.value })}
                className="w-full border border-slate-200 rounded-xl px-4 py-2 focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-500 mb-1">الصلاحية (Role)</label>
              <select
                value={formData.role}
                onChange={e => setFormData({ ...formData, role: e.target.value })}
                className="w-full border border-slate-200 rounded-xl px-4 py-2 focus:ring-2 focus:ring-indigo-500 bg-white"
              >
                <option value="cashier">كاشير (مبيعات فقط)</option>
                <option value="manager">مدير (جرد ومبيعات)</option>
                <option value="admin">مسؤول رئيسي (كامل الصلاحيات)</option>
              </select>
            </div>
            <div className="md:col-span-2 flex gap-2 justify-end mt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-4 py-2 text-slate-600 font-bold hover:bg-slate-100 rounded-xl transition-colors"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-6 py-2 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-colors shadow-md shadow-indigo-200"
              >
                حفظ المستخدم
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <table className="w-full text-right text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
            <tr>
              <th className="px-6 py-4 font-bold">اسم الدخول</th>
              <th className="px-6 py-4 font-bold">الاسم</th>
              <th className="px-6 py-4 font-bold">الصلاحية</th>
              <th className="px-6 py-4 font-bold">الحالة</th>
              <th className="px-6 py-4 font-bold">إجراءات المدير</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map(u => (
              <tr key={u.id} className="hover:bg-slate-50/50 transition-colors">
                <td className="px-6 py-4 font-mono font-bold text-slate-700" dir="ltr">
                  @{u.username}
                </td>
                <td className="px-6 py-4 font-bold text-slate-800">
                  {u.display_name}
                  {u.must_change_password === 1 && (
                    <span className="inline-flex items-center gap-1 text-[10px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full mr-2">
                      <KeyRound className="w-3 h-3" /> بانتظار تغيير كلمة السر
                    </span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                      u.role === 'admin'
                        ? 'bg-indigo-100 text-indigo-700'
                        : u.role === 'manager'
                          ? 'bg-blue-100 text-blue-700'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {u.role === 'admin' ? 'مسؤول' : u.role === 'manager' ? 'مدير' : 'كاشير'}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 w-fit ${
                      u.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {u.status === 'active' ? (
                      <UserCheck className="w-3 h-3" />
                    ) : (
                      <UserX className="w-3 h-3" />
                    )}
                    {u.status === 'active' ? 'نشط' : 'معطل'}
                  </span>
                </td>
                <td className="px-6 py-4">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openEdit(u)}
                      className="p-2 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-xl transition-colors tooltip-trigger"
                      title="تعديل الصلاحيات"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleResetPassword(u)}
                      className="p-2 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-xl transition-colors"
                      title="إعادة تعيين كلمة السر إجبارياً"
                    >
                      <KeyRound className="w-4 h-4" />
                    </button>
                    {u.username !== 'admin' && (
                      <button
                        onClick={() => handleToggleStatus(u)}
                        className={`p-2 rounded-xl transition-colors ${
                          u.status === 'active'
                            ? 'text-slate-400 hover:text-rose-600 hover:bg-rose-50'
                            : 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50'
                        }`}
                        title={u.status === 'active' ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                      >
                        {u.status === 'active' ? (
                          <UserX className="w-4 h-4" />
                        ) : (
                          <UserCheck className="w-4 h-4" />
                        )}
                      </button>
                    )}
                    {u.username !== 'admin' && u.id !== currentUser?.id && (
                      <button
                        onClick={() => handleDelete(u)}
                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors"
                        title="حذف نهائي"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Recovery Key Modal */}
      {recoveryKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl border border-amber-200">
            <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-4">
              <KeyRound className="w-8 h-8" />
            </div>
            <h3 className="text-2xl font-black text-center text-slate-800 mb-2">
              مفتاح استرجاع الطوارئ
            </h3>
            <p className="text-sm text-center text-slate-500 mb-6 leading-relaxed">
              هذا هو مفتاح الاسترجاع الخاص بك. <strong>لن يتم عرضه مرة أخرى.</strong> يرجى كتابته في
              ورقة أو تصويره وحفظه في مكان آمن.
            </p>
            <div className="bg-slate-100 border-2 border-dashed border-slate-300 rounded-xl p-4 mb-6">
              <p
                className="text-2xl font-mono font-black text-center text-indigo-700 tracking-widest select-all"
                dir="ltr"
              >
                {recoveryKey}
              </p>
            </div>
            <button
              onClick={() => setRecoveryKey(null)}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 px-4 rounded-xl transition-colors"
            >
              لقد قمت بحفظ المفتاح
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
