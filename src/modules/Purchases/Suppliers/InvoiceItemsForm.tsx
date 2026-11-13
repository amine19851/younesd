import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { getApiBase, getApiToken } from '../../../api/client';
import { useStore } from '../../../store/useStore';

type ItemRow = {
  productId: number | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  discount: number;
};
const emptyRow = (): ItemRow => ({
  productId: null,
  productName: '',
  quantity: 1,
  unitPrice: 0,
  discount: 0,
});

export default function InvoiceItemsForm({
  invoiceId,
  onSaved,
  onCancel,
}: {
  invoiceId: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const products = useStore(s => s.products);
  const [rows, setRows] = useState<ItemRow[]>([emptyRow()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateRow = (index: number, patch: Partial<ItemRow>) =>
    setRows(prev => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const handleProductPick = (index: number, name: string) => {
    const match = products.find(p => p.name === name);
    updateRow(index, {
      productName: name,
      productId: match ? Number(match.id) : null,
      unitPrice: match ? match.buyPrice : 0,
    });
  };

  const totalCents = rows.reduce(
    (sum, r) => sum + Math.round(r.quantity * r.unitPrice * 100) - Math.round(r.discount * 100),
    0
  );

  const handleSubmit = async () => {
    const valid = rows.filter(r => r.productName.trim() && r.quantity > 0 && r.unitPrice >= 0);
    if (valid.length === 0) {
      setError('أضف صنفاً واحداً على الأقل ببيانات صحيحة');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const token = getApiToken();
      const res = await fetch(`${getApiBase()}/api/suppliers/invoices/${invoiceId}/items`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          items: valid.map(r => ({
            productId: r.productId,
            productName: r.productName,
            quantity: r.quantity,
            unitPriceCents: Math.round(r.unitPrice * 100),
            discountCents: Math.round(r.discount * 100),
          })),
        }),
      });
      if (!res.ok) {
        setError('تعذر حفظ البنود');
        return;
      }
      onSaved();
    } catch {
      setError('تعذر الاتصال بالسيرفر');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div dir="rtl" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <h2 className="mb-4 text-lg font-black">إدخال بنود الفاتورة</h2>

        <div className="mb-3 max-h-80 space-y-2 overflow-y-auto">
          {rows.map((row, index) => (
            <div key={index} className="grid grid-cols-12 gap-2 items-center">
              <input
                list="product-options"
                value={row.productName}
                onChange={e => handleProductPick(index, e.target.value)}
                placeholder="اسم المنتج"
                className="col-span-4 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                value={row.quantity}
                onChange={e => updateRow(index, { quantity: Number(e.target.value) })}
                placeholder="الكمية"
                className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                value={row.unitPrice}
                onChange={e => updateRow(index, { unitPrice: Number(e.target.value) })}
                placeholder="سعر الوحدة"
                className="col-span-3 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
              <input
                type="number"
                min={0}
                step="0.01"
                value={row.discount}
                onChange={e => updateRow(index, { discount: Number(e.target.value) })}
                placeholder="خصم"
                className="col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
              <button
                onClick={() => setRows(prev => prev.filter((_, i) => i !== index))}
                className="col-span-1 text-red-500 hover:text-red-700"
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>

        <datalist id="product-options">
          {products.map(p => (
            <option key={p.id} value={p.name} />
          ))}
        </datalist>

        <button
          onClick={() => setRows(prev => [...prev, emptyRow()])}
          className="mb-4 flex items-center gap-1 text-sm font-bold text-emerald-600"
        >
          <Plus size={14} /> إضافة صنف
        </button>

        <div className="mb-3 text-left font-black text-lg">
          الإجمالي: {(totalCents / 100).toFixed(2)} دج
        </div>
        {error && <p className="mb-3 text-sm text-red-500">{error}</p>}

        <div className="flex gap-2">
          <button
            onClick={handleSubmit}
            disabled={saving}
            className="flex-1 rounded-xl bg-emerald-600 py-2.5 font-bold text-white disabled:opacity-50"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ البنود'}
          </button>
          <button
            onClick={onCancel}
            className="rounded-xl bg-slate-100 px-6 py-2.5 font-bold text-slate-600"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
}
