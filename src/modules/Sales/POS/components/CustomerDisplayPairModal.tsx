import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Copy, Check, ExternalLink, Tablet, Wifi, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { apiFetch } from '../../../../api/client';
import toast from 'react-hot-toast';

interface CustomerDisplayPairModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CustomerDisplayPairModal: React.FC<CustomerDisplayPairModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [lanIp, setLanIp] = useState<string>('localhost');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    apiFetch<{ ip: string }>('/system/network')
      .then(res => {
        if (isMounted && res?.ip && res.ip !== 'localhost' && res.ip !== '127.0.0.1') {
          setLanIp(res.ip);
        } else if (
          isMounted &&
          window.location.hostname &&
          window.location.hostname !== 'localhost'
        ) {
          setLanIp(window.location.hostname);
        }
      })
      .catch(() => {
        if (isMounted && window.location.hostname) {
          setLanIp(window.location.hostname);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const port = window.location.port ? `:${window.location.port}` : '';
  const protocol = window.location.protocol || 'http:';
  const displayUrl = `${protocol}//${lanIp}${port}/customer-display`;

  const handleCopy = useCallback(async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(displayUrl);
      }
      setCopied(true);
      posSounds.playSuccess();
      toast.success('تم نسخ رابط شاشة العميل!');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error('تعذر نسخ الرابط تلقائياً');
    }
  }, [displayUrl]);

  const handleOpenLocalWindow = () => {
    posSounds.playAdd();
    window.open(
      '/customer-display',
      'CustomerDisplay',
      'width=1024,height=768,menubar=no,toolbar=no'
    );
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          dir="rtl"
        >
          <motion.div
            initial={{ scale: 0.94, opacity: 0, y: 15 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.94, opacity: 0, y: 15 }}
            className="bg-white rounded-2xl p-5 sm:p-6 w-full max-w-lg text-right border border-slate-100 shadow-2xl relative overflow-hidden max-h-[90vh] flex flex-col pos-modal-container"
          >
            {/* Header */}
            <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-600 border border-indigo-100/80">
                  <Tablet className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-slate-800">
                    ربط شاشة ثانية / تابلت العميل
                  </h2>
                  <p className="text-xs text-slate-400 font-bold">
                    بث مباشر وسريع للسلة عبر شبكة الـ Wi-Fi المحلية
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                aria-label="إغلاق"
                className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-full transition-all"
              >
                <X size={18} />
              </button>
            </div>

            {/* Content Body */}
            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-4">
              {/* QR Code Frame */}
              <div className="flex flex-col items-center justify-center p-5 bg-gradient-to-b from-indigo-50/50 to-slate-50 rounded-2xl border border-indigo-100/60 text-center">
                <div className="bg-white p-3.5 rounded-2xl shadow-md border border-slate-100 mb-3">
                  <QRCodeSVG value={displayUrl} size={180} level="M" includeMargin={false} />
                </div>
                <div className="flex items-center gap-1.5 text-indigo-700 font-black text-xs bg-white px-3 py-1 rounded-full shadow-sm border border-indigo-100">
                  <QrCode className="w-3.5 h-3.5" />
                  <span>امسح الرمز بكاميرا التابلت أو الهاتف</span>
                </div>
              </div>

              {/* URL Display and Copy */}
              <div>
                <label className="text-xs font-black text-slate-500 mb-1.5 block">
                  رابط الشاشة على الشبكة المحلية (LAN URL):
                </label>
                <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl p-1.5 focus-within:border-indigo-500 transition-all">
                  <input
                    type="text"
                    readOnly
                    value={displayUrl}
                    className="flex-1 bg-transparent px-2.5 py-1 text-xs font-mono font-bold text-slate-700 outline-none select-all"
                    dir="ltr"
                  />
                  <button
                    onClick={handleCopy}
                    className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-black transition-all ${
                      copied
                        ? 'bg-emerald-500 text-white shadow-sm'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 active:scale-95'
                    }`}
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>تم النسخ</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>نسخ الرابط</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Explanatory Info Card */}
              <div className="p-3.5 bg-blue-50/70 border border-blue-100/80 rounded-2xl text-xs text-blue-900 leading-relaxed font-bold space-y-1">
                <div className="flex items-center gap-1.5 text-blue-700 font-black">
                  <Wifi className="w-4 h-4 shrink-0" />
                  <span>إرشادات التوصيل السريع:</span>
                </div>
                <p className="text-slate-600 font-medium text-[11px]">
                  • تأكد من اتصال جهاز التابلت بنفس شبكة الـ Wi-Fi المتصل بها هذا الحاسوب.
                </p>
                <p className="text-slate-600 font-medium text-[11px]">
                  • ستتحدث شاشة الزبون تلقائياً ولحظياً (&lt;20ms) مع كل باركود يتم مسحه دون الحاجة
                  لأي كابلات.
                </p>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleOpenLocalWindow}
                  className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 font-black rounded-2xl text-slate-700 transition-all text-xs flex items-center justify-center gap-1.5 active:scale-[0.98]"
                >
                  <ExternalLink className="w-4 h-4 text-slate-500" />
                  <span>فتح شاشة محلية منفصلة</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-3 px-6 bg-slate-800 hover:bg-slate-900 text-white font-black rounded-2xl transition-all text-xs active:scale-[0.98]"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
