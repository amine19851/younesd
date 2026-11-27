import React, { useState, useEffect, useCallback } from 'react';
import { Copy, Check, ExternalLink, Tablet, Wifi, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from '../../../../shared/components/Modal';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { getTerminalId } from '../../../../shared/utils/customerDisplaySocket';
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
  const [lanPort, setLanPort] = useState<string>('');
  const [lanAllowed, setLanAllowed] = useState<boolean | null>(null);
  const [pairToken, setPairToken] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    apiFetch<{
      ip: string;
      port?: number;
      allowLan?: boolean;
      boundHost?: string;
      displayPairToken?: string;
    }>('/api/system/network')
      .then(res => {
        if (!isMounted) return;
        if (typeof res?.allowLan === 'boolean') {
          setLanAllowed(res.allowLan && res.boundHost !== '127.0.0.1');
        } else if (res?.boundHost) {
          setLanAllowed(res.boundHost !== '127.0.0.1');
        }
        if (typeof res?.displayPairToken === 'string' && res.displayPairToken.trim()) {
          setPairToken(res.displayPairToken.trim());
        }
        if (typeof res?.port === 'number' && res.port > 0 && !window.location.port) {
          setLanPort(`:${res.port}`);
        }
        if (res?.ip && res.ip !== 'localhost' && res.ip !== '127.0.0.1') {
          setLanIp(res.ip);
        } else if (window.location.hostname && window.location.hostname !== 'localhost') {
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

  const terminalId = getTerminalId();
  const port = window.location.port ? `:${window.location.port}` : lanPort;
  const protocol = window.location.protocol || 'http:';
  const baseDisplayUrl = `${protocol}//${lanIp}${port}/customer-display?terminalId=${encodeURIComponent(terminalId)}`;
  const displayUrl = pairToken
    ? `${baseDisplayUrl}&pairToken=${encodeURIComponent(pairToken)}`
    : baseDisplayUrl;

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
    const localUrl =
      terminalId && terminalId !== 'term_1'
        ? `/customer-display?terminalId=${encodeURIComponent(terminalId)}`
        : '/customer-display';
    window.open(localUrl, 'CustomerDisplay', 'width=1024,height=768,menubar=no,toolbar=no');
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 border border-indigo-100/80 dark:border-indigo-800">
            <Tablet className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-black text-slate-800 dark:text-slate-100">
              ربط شاشة ثانية / تابلت العميل
            </h2>
            <p className="text-xs text-slate-400 font-bold">
              بث مباشر وسريع للسلة عبر شبكة الـ Wi-Fi المحلية
            </p>
          </div>
        </div>
      }
    >
      <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar space-y-4">
        {/* QR Code Frame */}
        <div className="flex flex-col items-center justify-center p-5 bg-gradient-to-b from-indigo-50/50 to-slate-50 dark:from-indigo-950/30 dark:to-slate-800/60 rounded-2xl border border-indigo-100/60 dark:border-indigo-900 text-center">
          <div className="bg-white p-3.5 rounded-2xl shadow-md border border-slate-100 mb-3">
            <QRCodeSVG value={displayUrl} size={180} level="M" includeMargin={false} />
          </div>
          <div className="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-black text-xs bg-white dark:bg-slate-900 px-3 py-1 rounded-full shadow-sm border border-indigo-100 dark:border-indigo-800">
            <QrCode className="w-3.5 h-3.5" />
            <span>امسح الرمز بكاميرا التابلت أو الهاتف</span>
          </div>
        </div>

        {/* URL Display and Copy */}
        <div>
          <label className="text-xs font-black text-slate-500 dark:text-slate-400 mb-1.5 block">
            رابط الشاشة على الشبكة المحلية (LAN URL):
          </label>
          <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-1.5 focus-within:border-indigo-500 transition-all">
            <input
              type="text"
              readOnly
              value={displayUrl}
              className="flex-1 bg-transparent px-2.5 py-1 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 outline-none select-all"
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

        {/* LAN disabled warning */}
        {lanAllowed === false && (
          <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl text-xs text-amber-800 dark:text-amber-300 font-bold leading-relaxed">
            ⚠️ وضع الشبكة المحلية (LAN) معطل حالياً والخادم مرتبط بالعنوان المحلي 127.0.0.1. لتشغيل
            شاشة التابلت عبر Wi-Fi، فعّل خيار الشبكة المحلية في إعدادات الأجهزة ثم أعد تشغيل الخادم.
          </div>
        )}

        {/* Explanatory Info Card */}
        <div className="p-3.5 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100/80 dark:border-blue-800 rounded-2xl text-xs text-blue-900 dark:text-blue-200 leading-relaxed font-bold space-y-1">
          <div className="flex items-center gap-1.5 text-blue-700 dark:text-blue-300 font-black">
            <Wifi className="w-4 h-4 shrink-0" />
            <span>إرشادات التوصيل السريع:</span>
          </div>
          <p className="text-slate-600 dark:text-slate-300 font-medium text-[11px]">
            • تأكد من اتصال جهاز التابلت بنفس شبكة الـ Wi-Fi المتصل بها هذا الحاسوب.
          </p>
          <p className="text-slate-600 dark:text-slate-300 font-medium text-[11px]">
            • ستتحدث شاشة الزبون تلقائياً ولحظياً (&lt;20ms) مع كل باركود يتم مسحه دون الحاجة لأي
            كابلات.
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleOpenLocalWindow}
            className="flex-1 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-black rounded-2xl text-slate-700 dark:text-slate-200 transition-all text-xs flex items-center justify-center gap-1.5 active:scale-[0.98]"
          >
            <ExternalLink className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>فتح شاشة محلية منفصلة</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="py-3 px-6 bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-slate-600 text-white font-black rounded-2xl transition-all text-xs active:scale-[0.98]"
          >
            إغلاق
          </button>
        </div>
      </div>
    </Modal>
  );
};
