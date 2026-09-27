import React, { useState, useRef } from 'react';
import {
  UploadCloud,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  X,
  Users,
  Package,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { parseCSV } from '../../../shared/utils/csvParser';
import { useStore } from '../../../store/useStore';

interface PreviewRow {
  row: number;
  name: string;
  barcode: string;
  price: number;
  status: string;
  error?: string;
  raw: Record<string, string>;
}

export default function ImportCenterSettings() {
  const loadCoreData = useStore(state => state.loadCoreData);
  const [activeTab, setActiveTab] = useState<'products' | 'customers'>('products');
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewRow[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processFile = (selected: File) => {
    if (!selected.name.toLowerCase().endsWith('.csv')) {
      toast.error('الرجاء اختيار ملف CSV صالح');
      return;
    }
    setFile(selected);
    setIsProcessing(true);

    const reader = new FileReader();
    reader.onload = event => {
      try {
        const text = event.target?.result as string;
        const parsed = parseCSV(text);

        // Map to our internal preview format
        const mapped = parsed.map((row, idx) => {
          if (activeTab === 'products') {
            const name = row['name'] || row['اسم'] || row['الاسم'] || '';
            const barcode = row['barcode'] || row['باركود'] || row['الباركود'] || '';
            const price = parseFloat(row['price'] || row['سعر'] || row['السعر'] || '0');

            const isValid = name.length > 0 && barcode.length > 0 && price > 0;
            return {
              row: idx + 2,
              name,
              barcode,
              price,
              status: isValid ? 'valid' : 'error',
              error: !isValid ? 'بيانات ناقصة (الاسم، الباركود أو السعر)' : undefined,
              raw: row,
            };
          } else {
            const name = row['name'] || row['اسم'] || row['الاسم'] || '';
            const phone = row['phone'] || row['هاتف'] || row['رقم الهاتف'] || '';

            const isValid = name.length > 0;
            return {
              row: idx + 2,
              name,
              barcode: phone, // using barcode field in UI for phone temporarily
              price: 0,
              status: isValid ? 'valid' : 'error',
              error: !isValid ? 'الاسم مفقود' : undefined,
              raw: row,
            };
          }
        });

        setPreviewData(mapped);
      } catch {
        toast.error('حدث خطأ أثناء قراءة الملف');
      } finally {
        setIsProcessing(false);
      }
    };
    reader.onerror = () => {
      toast.error('تعذر قراءة الملف');
      setIsProcessing(false);
    };
    reader.readAsText(selected, 'UTF-8');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const selected = e.target.files[0];
      if (selected) processFile(selected);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const selected = e.dataTransfer.files[0];
      if (selected) processFile(selected);
    }
  };

  const handleCancel = () => {
    setFile(null);
    setPreviewData([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleConfirmImport = async () => {
    setIsProcessing(true);
    try {
      const validRows = previewData.filter(d => d.status === 'valid');
      if (validRows.length === 0) {
        toast.error('لا توجد بيانات صالحة للاستيراد');
        setIsProcessing(false);
        return;
      }

      const endpoint = activeTab === 'products' ? '/api/import/products' : '/api/import/customers';
      const payloadKey = activeTab === 'products' ? 'products' : 'customers';

      const token = localStorage.getItem('token');
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ [payloadKey]: validRows }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'فشل الاستيراد من الخادم');
      }

      toast.success(`تم استيراد ${data.imported} بنجاح! تم تخطي ${data.skipped}`);
      loadCoreData().catch(() => {});
      if (data.errors && data.errors.length > 0) {
        console.warn('Import errors:', data.errors);
        toast.error(`يوجد ${data.errors.length} خطأ، يرجى مراجعة وحدة التحكم (Console)`);
      }

      handleCancel();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'فشل الاستيراد، يرجى المحاولة لاحقاً';
      toast.error(msg);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6" dir="rtl">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-xl font-black text-slate-800 mb-2">مركز الاستيراد</h2>
        <p className="text-slate-500 text-sm leading-relaxed">
          قم باستيراد المنتجات والزبائن دفعة واحدة عبر ملفات CSV.
        </p>
      </div>

      <div className="flex gap-4 mb-8">
        <button
          type="button"
          onClick={() => {
            setActiveTab('products');
            handleCancel();
          }}
          className={`flex-1 flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors ${
            activeTab === 'products'
              ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
          }`}
        >
          <Package
            className={`w-8 h-8 mb-2 ${activeTab === 'products' ? 'text-indigo-600' : 'text-slate-400'}`}
          />
          <span className="font-bold">استيراد المنتجات</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('customers');
            handleCancel();
          }}
          className={`flex-1 flex flex-col items-center justify-center p-4 rounded-xl border-2 transition-colors ${
            activeTab === 'customers'
              ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
              : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100'
          }`}
        >
          <Users
            className={`w-8 h-8 mb-2 ${activeTab === 'customers' ? 'text-indigo-600' : 'text-slate-400'}`}
          />
          <span className="font-bold">استيراد الزبائن</span>
        </button>
      </div>

      {!file ? (
        <div
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          className="border-2 border-dashed border-slate-300 rounded-2xl p-10 flex flex-col items-center justify-center text-center bg-slate-50 hover:bg-slate-100 transition-colors cursor-pointer"
          onClick={() => fileInputRef.current?.click()}
        >
          <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center shadow-sm mb-4">
            <UploadCloud className="w-8 h-8 text-indigo-500" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-1">اسحب وأفلت ملف الـ CSV هنا</h3>
          <p className="text-sm text-slate-500 mb-6">
            أو انقر لاختيار ملف من جهازك. الحد الأقصى لحجم الملف هو 5MB.
          </p>
          <button
            type="button"
            className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-colors"
          >
            استعراض الملفات
          </button>
          <input
            type="file"
            accept=".csv"
            className="hidden"
            ref={fileInputRef}
            onChange={handleFileChange}
          />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex items-center gap-3">
              <FileSpreadsheet className="w-8 h-8 text-emerald-500" />
              <div>
                <p className="font-bold text-slate-800">{file.name}</p>
                <p className="text-xs text-slate-500">{(file.size / 1024).toFixed(2)} KB</p>
              </div>
            </div>
            <button
              onClick={handleCancel}
              className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {isProcessing ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-500">
              <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin mb-4" />
              <p className="font-medium text-sm">جاري قراءة الملف وتحليل البيانات...</p>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex justify-between items-center">
                <h3 className="font-bold text-slate-800 text-sm">معاينة البيانات (Dry-Run)</h3>
                <span className="bg-emerald-100 text-emerald-800 text-xs font-bold px-2.5 py-1 rounded-full">
                  {previewData.filter(d => d.status === 'valid').length} صف صالح
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3">#</th>
                      <th className="px-4 py-3">الاسم</th>
                      <th className="px-4 py-3">الباركود</th>
                      <th className="px-4 py-3">السعر</th>
                      <th className="px-4 py-3">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewData.map((row, idx) => (
                      <tr key={idx} className={row.status === 'error' ? 'bg-red-50' : 'bg-white'}>
                        <td className="px-4 py-3 text-slate-500">{row.row}</td>
                        <td className="px-4 py-3 font-medium text-slate-800">{row.name || '-'}</td>
                        <td className="px-4 py-3 text-slate-600">{row.barcode}</td>
                        <td className="px-4 py-3 text-slate-600">{row.price} د.ج</td>
                        <td className="px-4 py-3">
                          {row.status === 'error' ? (
                            <div className="flex items-center gap-1.5 text-red-600 text-xs font-bold">
                              <AlertCircle className="w-4 h-4" />
                              {row.error}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 text-emerald-600 text-xs font-bold">
                              <CheckCircle2 className="w-4 h-4" />
                              صالح
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex gap-3 justify-end pt-4">
            <button
              type="button"
              onClick={handleCancel}
              className="px-6 py-2.5 bg-slate-100 text-slate-700 font-bold rounded-xl hover:bg-slate-200 transition-colors"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={isProcessing || previewData.filter(d => d.status === 'valid').length === 0}
              className="px-6 py-2.5 bg-indigo-600 text-white font-bold rounded-xl hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              تأكيد الاستيراد
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
