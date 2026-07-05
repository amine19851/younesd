import React, { useState } from 'react';
import { Image, ZoomOut, ZoomIn, FileText, MessageSquare, Send } from 'lucide-react';
import { getAssetUrl } from '../../../../../api/client';

interface OCRViewerProps {
  previewImageUrl: string | null;
  totalAmount: number;
  totalExtracted: number;
  newCount: number;
  hikeCount: number;
  avgConfidence: number;
  detectedSupplierName?: string;
  invoiceNumber?: string;
}

type ChatMessage = { role: 'user' | 'ai'; text: string };

export function OCRViewer({
  previewImageUrl,
  totalAmount,
  totalExtracted,
  newCount,
  hikeCount,
  avgConfidence,
  detectedSupplierName,
  invoiceNumber,
}: OCRViewerProps) {
  const [imageZoom, setImageZoom] = useState(1);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    setChatMessages([...chatMessages, { role: 'user', text: chatInput }]);
    setChatInput('');
    setTimeout(() => {
      setChatMessages((prev: ChatMessage[]) => [
        ...prev,
        {
          role: 'ai',
          text:
            `حسب الفاتورة المقروءة: الإجمالي ${totalAmount.toLocaleString()} دج، ${totalExtracted} منتج، ${newCount} جديد، ${hikeCount} ارتفاع سعر. متوسط الثقة ${avgConfidence}%.` +
            (detectedSupplierName ? ` المورد: ${detectedSupplierName}` : '') +
            (invoiceNumber ? ` رقم الفاتورة: ${invoiceNumber}` : ''),
        },
      ]);
    }, 500);
  };

  return (
    <div className="xl:col-span-1 space-y-6 flex flex-col">
      {/* Image Preview */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 shadow-sm flex flex-col h-72 relative overflow-hidden">
        <div className="flex justify-between items-center mb-3">
          <h4 className="font-black text-xs text-slate-800 flex items-center gap-1.5">
            <Image className="w-4 h-4 text-indigo-500" /> المستند الأصلي
          </h4>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setImageZoom((z: number) => Math.max(0.5, z - 0.25))}
              className="w-7 h-7 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5 text-slate-600" />
            </button>
            <span className="text-[10px] font-mono font-bold text-slate-500 w-8 text-center">
              {Math.round(imageZoom * 100)}%
            </span>
            <button
              onClick={() => setImageZoom((z: number) => Math.min(3, z + 0.25))}
              className="w-7 h-7 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center justify-center transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5 text-slate-600" />
            </button>
          </div>
        </div>
        <div className="flex-1 bg-slate-100 rounded-2xl border border-slate-200 overflow-auto relative">
          {previewImageUrl ? (
            <img
              src={getAssetUrl(previewImageUrl)}
              alt="فاتورة أصلية"
              className="transition-transform duration-200 origin-top-right"
              style={{
                transform: `scale(${imageZoom})`,
                maxWidth: imageZoom <= 1 ? '100%' : 'none',
              }}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-slate-400">
              <FileText className="w-8 h-8" />
            </div>
          )}
        </div>
      </div>

      {/* Chat */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm flex-1 flex flex-col min-h-[280px]">
        <div className="bg-indigo-50 border-b border-indigo-100 p-4 flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-indigo-600" />
          <h4 className="font-black text-xs text-indigo-900">اسأل عن الفاتورة</h4>
        </div>
        <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-slate-50/50">
          <div className="bg-indigo-100/50 text-indigo-800 p-3 rounded-xl rounded-tr-none text-xs font-medium w-5/6 shadow-sm border border-indigo-100">
            مرحباً! يمكنك سؤالي عن تفاصيل الفاتورة.
          </div>
          {chatMessages.map((msg: ChatMessage, i: number) => (
            <div
              key={i}
              className={`p-3 rounded-xl text-xs font-medium w-5/6 shadow-sm border ${msg.role === 'user' ? 'bg-indigo-600 text-white rounded-tl-none self-end mr-auto border-indigo-700' : 'bg-indigo-100/50 text-indigo-800 rounded-tr-none border-indigo-100'}`}
            >
              {msg.text}
            </div>
          ))}
        </div>
        <form
          onSubmit={handleSendChat}
          className="p-3 border-t border-slate-100 bg-white flex gap-2"
        >
          <input
            type="text"
            value={chatInput}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setChatInput(e.target.value)}
            placeholder="اسأل هنا..."
            className="flex-1 bg-slate-100 border border-slate-200 rounded-xl px-4 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all font-semibold"
          />
          <button
            type="submit"
            className="w-9 h-9 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl flex items-center justify-center transition-colors shadow-md shadow-indigo-200"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
