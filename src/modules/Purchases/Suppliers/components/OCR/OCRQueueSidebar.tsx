import React from 'react';
import { Layers, UploadCloud } from 'lucide-react';
import type { QueueItem, EnhanceMode } from '../../utils/ocrParser';

interface OCRQueueSidebarProps {
  invoiceQueue: QueueItem[];
  ocrProgress: number;
  enhanceMode: EnhanceMode;
  setEnhanceMode: (mode: EnhanceMode) => void;
  fileInputRef: React.RefObject<HTMLInputElement>;
  handleFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  setPreviewImageUrl: (url: string | null) => void;
  setSelectedFile: (name: string | null) => void;
}

export function OCRQueueSidebar({
  invoiceQueue,
  ocrProgress,
  enhanceMode,
  setEnhanceMode,
  fileInputRef,
  handleFileSelect,
  setPreviewImageUrl,
  setSelectedFile,
}: OCRQueueSidebarProps) {
  return (
    <div className="lg:col-span-1 border border-slate-200 bg-white rounded-3xl p-5 shadow-sm flex flex-col h-full">
      <h4 className="font-black text-sm text-slate-800 flex items-center gap-2 mb-4">
        <Layers className="w-5 h-5 text-indigo-600" />
        طابور الفواتير
      </h4>

      <div className="space-y-3 flex-1 overflow-y-auto">
        {invoiceQueue.length === 0 ? (
          <div className="text-center p-6 border border-dashed border-slate-200 rounded-2xl bg-slate-50">
            <p className="text-xs text-slate-500 font-medium">لا توجد فواتير</p>
          </div>
        ) : (
          invoiceQueue.map(inv => (
            <div
              key={inv.id}
              onClick={() => {
                if (inv.status === 'done' && inv.imageUrl) {
                  setPreviewImageUrl(inv.imageUrl);
                  setSelectedFile(inv.name);
                }
              }}
              className={`p-3 rounded-xl border cursor-pointer transition-all ${inv.status === 'processing' ? 'bg-indigo-50 border-indigo-200' : inv.status === 'done' ? 'bg-emerald-50 border-emerald-200 hover:shadow-md' : inv.status === 'error' ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-200'}`}
            >
              <p className="text-xs font-bold text-slate-700 truncate">{inv.name}</p>
              <div className="flex justify-between items-center mt-2">
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${inv.status === 'processing' ? 'bg-indigo-200 text-indigo-800 animate-pulse' : inv.status === 'done' ? 'bg-emerald-200 text-emerald-800' : inv.status === 'error' ? 'bg-rose-200 text-rose-800' : 'bg-slate-200 text-slate-600'}`}
                >
                  {inv.status === 'processing'
                    ? 'جاري القراءة...'
                    : inv.status === 'done'
                      ? 'مكتمل'
                      : inv.status === 'error'
                        ? 'خطأ'
                        : 'في الانتظار'}
                </span>
              </div>
              {inv.status === 'processing' && (
                <div className="w-full bg-indigo-100 h-1.5 rounded-full mt-2 overflow-hidden">
                  <div
                    className="bg-indigo-500 h-full rounded-full transition-all duration-300"
                    style={{ width: `${ocrProgress}%` }}
                  />
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className="mt-4 pt-4 border-t border-slate-100 space-y-2">
        <p className="text-[10px] font-bold text-slate-500 mb-1">فلتر المعالجة المسبقة:</p>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['grayscale', 'رمادي'],
              ['highContrast', 'تباين عالي'],
              ['binarize', 'أبيض/أسود'],
              ['none', 'بدون'],
            ] as [EnhanceMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => setEnhanceMode(mode)}
              className={`text-[10px] py-1.5 rounded-lg font-bold transition-colors ${enhanceMode === mode ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 space-y-2">
        <label className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors">
          <UploadCloud className="w-4 h-4" />
          رفع صورة فاتورة
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={handleFileSelect}
            multiple
          />
        </label>
      </div>
    </div>
  );
}
