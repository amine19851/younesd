import React, { useState, useMemo } from 'react';
import { useStore } from '../../../store/useStore';
import {
  Printer,
  Zap,
  Wifi,
  Save,
  Loader2,
  Volume2,
  Monitor,
  ExternalLink,
  QrCode,
  Usb,
  AlertTriangle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiFetch } from '../../../api/client';
import { EscposBuilder } from '../../../core/hardware/escpos';
import { printerService, type ReceiptData } from '../../../core/hardware/printerService';
import { posSounds, type SoundProfileId } from '../../../shared/utils/audioUtils';
import { CustomerDisplayPairModal } from '../../Sales/POS/components/CustomerDisplayPairModal';
import { parseBarcodeOrScale, validateEan13Checksum } from '../../../shared/utils/scaleBarcode';
import { Scale, Network } from 'lucide-react';

export default function HardwareSettings() {
  const settings = useStore(state => state.settings);
  const saveSettings = useStore(state => state.saveSettings);
  const currentUser = useStore(state => state.currentUser);
  const canEdit = !currentUser?.role?.name || currentUser.role.name === 'admin';

  const [isSaving, setIsSaving] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [testingDrawer, setTestingDrawer] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [pairingUsb, setPairingUsb] = useState(false);
  const [pairedUsbLabel, setPairedUsbLabel] = useState<string | null>(null);
  const [showPairModal, setShowPairModal] = useState(false);

  const [scaleTestBarcode, setScaleTestBarcode] = useState('');
  const [scaleTestResult, setScaleTestResult] = useState<string | null>(null);

  const storeForm = useMemo(
    () => ({
      paperSize: (settings.paperSize as '58mm' | '80mm' | 'A4') || '80mm',
      printMode: (settings.printMode as 'browser' | 'escpos_network' | 'escpos_usb') || 'browser',
      printerIp: (settings.printerIp as string) || '192.168.1.100',
      printerPort: Number(settings.printerPort ?? 9100),
      autoPrintInvoice: Boolean(settings.autoPrintInvoice),
      autoOpenDrawer: Boolean(settings.autoOpenDrawer),
      arabicRasterMode: Boolean(settings.arabicRasterMode),
      barcodeSound: Boolean(settings.barcodeSound ?? true),
      soundProfile: ((settings.soundProfile as SoundProfileId) || 'zebra-laser') as SoundProfileId,
      soundVolume: Number.isFinite(Number(settings.soundVolume))
        ? Math.max(25, Math.min(100, Number(settings.soundVolume)))
        : 85,
      scaleWeightPrefixes: (settings.scaleWeightPrefixes as string) || '20,21,24,25,26,27,28,29',
      scalePricePrefixes: (settings.scalePricePrefixes as string) || '22,23',
      scalePriceDivisor:
        Number.isFinite(Number(settings.scalePriceDivisor)) &&
        Number(settings.scalePriceDivisor) > 0
          ? Number(settings.scalePriceDivisor)
          : 1,
      scaleValidateChecksum: Boolean(settings.scaleValidateChecksum),
      allowLan: Boolean(settings.allowLan),
    }),
    [
      settings.paperSize,
      settings.printMode,
      settings.printerIp,
      settings.printerPort,
      settings.autoPrintInvoice,
      settings.autoOpenDrawer,
      settings.arabicRasterMode,
      settings.barcodeSound,
      settings.soundProfile,
      settings.soundVolume,
      settings.scaleWeightPrefixes,
      settings.scalePricePrefixes,
      settings.scalePriceDivisor,
      settings.scaleValidateChecksum,
      settings.allowLan,
    ]
  );
  const [draft, setDraft] = useState<typeof storeForm | null>(null);
  const form = draft ?? storeForm;
  const setForm = (updater: React.SetStateAction<typeof storeForm>) => {
    setDraft(prevDraft => {
      const current = prevDraft ?? storeForm;
      return typeof updater === 'function' ? updater(current) : updater;
    });
  };

  const handleTestScaleBarcode = () => {
    const code = scaleTestBarcode.trim();
    if (!code) {
      setScaleTestResult('يرجى إدخال باركود ميزان للتجربة');
      return;
    }
    const weightPrefixes = form.scaleWeightPrefixes
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const pricePrefixes = form.scalePricePrefixes
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const allProds = useStore.getState().products;
    const parsed = parseBarcodeOrScale(code, allProds, {
      weightPrefixes,
      pricePrefixes,
      priceDivisor: form.scalePriceDivisor,
      validateChecksum: form.scaleValidateChecksum,
    });
    if (parsed) {
      const unitDesc = parsed.totalPrice
        ? `${parsed.qty} كغ (السعر: ${parsed.totalPrice} د.ج)`
        : `${parsed.qty} ${parsed.isScale ? 'كغ' : 'قطعة'}`;
      setScaleTestResult(
        `✅ نجاح التفكيك: منتج [${parsed.product.name}] - الكمية المحسوبة: [${unitDesc}]`
      );
    } else {
      const isEan13 = /^\d{13}$/.test(code);
      const validCheck = isEan13 ? validateEan13Checksum(code) : false;
      setScaleTestResult(
        `❌ تعذر مطابقة الباركود مع أي منتج أو بادئة ميزان. (صحة رقم التحقق EAN-13 Checksum: ${validCheck ? 'سليم' : 'معيب/غير صالح'})`
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setIsSaving(true);

    const prevAllowLan = Boolean(settings.allowLan);
    const res = await saveSettings(form);
    if (res.success) {
      if (typeof posSounds.setBarcodeSoundEnabled === 'function') {
        posSounds.setBarcodeSoundEnabled(form.barcodeSound);
      }
      if (typeof posSounds.setProfile === 'function') {
        posSounds.setProfile(form.soundProfile);
      }
      if (typeof posSounds.setVolume === 'function') {
        posSounds.setVolume(form.soundVolume / 100);
      }
    }
    const lanChanged = prevAllowLan !== form.allowLan;
    if (res.success && (lanChanged || form.allowLan)) {
      const electronApi = (
        window as unknown as {
          electron?: {
            setNetworkConfig?: (cfg: {
              allowLan: boolean;
              restartBackend?: boolean;
              onlyIfChanged?: boolean;
            }) => Promise<{
              success?: boolean;
              cancelled?: boolean;
              restarted?: boolean;
              ready?: boolean;
            }>;
          };
        }
      ).electron;
      if (electronApi && typeof electronApi.setNetworkConfig === 'function') {
        try {
          const netRes = await electronApi.setNetworkConfig(
            lanChanged
              ? { allowLan: form.allowLan, restartBackend: true }
              : { allowLan: form.allowLan, restartBackend: true, onlyIfChanged: true }
          );
          if (netRes?.cancelled) {
            const revertedForm = { ...form, allowLan: prevAllowLan };
            setForm(revertedForm);
            await saveSettings(revertedForm);
            toast('تم إلغاء تفعيل الاتصال الشبكي (LAN)');
          } else if (netRes?.restarted) {
            if (netRes.ready === false) {
              toast.error(
                'تم حفظ إعدادات الشبكة لكن الخادم المحلي تعثر في إعادة التشغيل؛ يرجى إعادة تشغيل التطبيق'
              );
            } else {
              toast.success(
                form.allowLan
                  ? 'تم تفعيل الاتصال الشبكي (LAN) وإعادة ربط الخادم بنجاح'
                  : 'تم تقييد الاتصال محلياً (127.0.0.1) وإعادة ربط الخادم بنجاح'
              );
            }
          }
        } catch {
          if (lanChanged) {
            toast('يرجى إعادة تشغيل التطبيق لتطبيق إعداد الشبكة المحلية (LAN)');
          }
        }
      } else if (lanChanged) {
        toast('يرجى إعادة تشغيل الخادم لتفعيل تغيير وضع الشبكة المحلية (LAN)');
      }
    } else if (!res.success) {
      setForm({
        paperSize: (settings.paperSize as '58mm' | '80mm' | 'A4') || '80mm',
        printMode: (settings.printMode as 'browser' | 'escpos_network' | 'escpos_usb') || 'browser',
        printerIp: (settings.printerIp as string) || '192.168.1.100',
        printerPort: Number(settings.printerPort ?? 9100),
        autoPrintInvoice: Boolean(settings.autoPrintInvoice),
        autoOpenDrawer: Boolean(settings.autoOpenDrawer),
        arabicRasterMode: Boolean(settings.arabicRasterMode),
        barcodeSound: Boolean(settings.barcodeSound ?? true),
        soundProfile: ((settings.soundProfile as SoundProfileId) ||
          'zebra-laser') as SoundProfileId,
        soundVolume: Number.isFinite(Number(settings.soundVolume))
          ? Math.max(25, Math.min(100, Number(settings.soundVolume)))
          : 85,
        scaleWeightPrefixes: (settings.scaleWeightPrefixes as string) || '20,21,24,25,26,27,28,29',
        scalePricePrefixes: (settings.scalePricePrefixes as string) || '22,23',
        scalePriceDivisor:
          Number.isFinite(Number(settings.scalePriceDivisor)) &&
          Number(settings.scalePriceDivisor) > 0
            ? Number(settings.scalePriceDivisor)
            : 1,
        scaleValidateChecksum: Boolean(settings.scaleValidateChecksum),
        allowLan: Boolean(settings.allowLan),
      });
    }
    setIsSaving(false);
  };

  const handleTestPrint = async () => {
    setTestingPrint(true);
    try {
      if (form.printMode === 'escpos_network') {
        const builder = new EscposBuilder();
        if (form.arabicRasterMode && typeof document !== 'undefined') {
          const canvas = document.createElement('canvas');
          canvas.width = form.paperSize === '58mm' ? 384 : 576;
          canvas.height = 120;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = '#000000';
            ctx.font = 'bold 22px Arial, Tahoma, sans-serif';
            ctx.textAlign = 'center';
            ctx.direction = 'rtl';
            ctx.fillText('تجربة طباعة - سوبر بوس', canvas.width / 2, 45);
            ctx.font = '16px Arial, Tahoma, sans-serif';
            ctx.fillText('طباعة نقطية عربية فائقة الوضوح (Bitmap Raster)', canvas.width / 2, 80);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            builder.fromRgba(imgData.data, canvas.width, canvas.height);
          }
        } else {
          builder.align('center').bold(true).text('TEST PRINT - SUPERPOS\n\n');
        }
        builder.feed(2).cut();
        const dummyReceipt = builder.toBase64();
        const res = await apiFetch<{ success: boolean; message?: string; error?: string }>(
          '/api/hardware/print',
          {
            method: 'POST',
            body: JSON.stringify({
              ip: form.printerIp,
              port: form.printerPort,
              data: dummyReceipt,
              encoding: 'base64',
            }),
          }
        );
        if (res?.success) {
          toast.success(res?.message || 'تمت الطباعة التجريبية بنجاح على طابعة الشبكة');
        } else {
          toast.error(res?.error || res?.message || 'فشلت الطباعة التجريبية');
        }
      } else if (form.printMode === 'escpos_usb') {
        const usbRes = await printerService.printReceipt(
          {
            invoiceNumber: 'TEST-USB-001',
            date: new Date().toISOString(),
            items: [{ name: 'منتج تجريبي', quantity: 1, unitPriceCents: 10000, totalCents: 10000 }],
            subtotalCents: 10000,
            discountCents: 0,
            totalCents: 10000,
            cashierName: 'المدير',
          },
          {
            printMode: 'escpos_usb',
            paperSize: form.paperSize,
            arabicRasterMode: form.arabicRasterMode,
            storeName: (settings.storeName as string) || 'سوبر بوس',
            currency: (settings.currency as string) || 'د.ج',
          }
        );
        if (usbRes.success) {
          toast.success('تمت الطباعة التجريبية عبر طابعة USB بنجاح');
        } else {
          toast.error(usbRes.error || 'تعذر الطباعة عبر USB');
        }
      } else if (form.printMode === 'browser') {
        const testReceipt: ReceiptData = {
          invoiceNumber: 'TEST-001',
          date: new Date().toISOString(),
          items: [
            { name: 'منتج تجريبي 1', quantity: 1, unitPriceCents: 15000, totalCents: 15000 },
            { name: 'منتج تجريبي 2', quantity: 2, unitPriceCents: 5000, totalCents: 10000 },
          ],
          subtotalCents: 25000,
          discountCents: 0,
          totalCents: 25000,
          cashierName: 'المدير',
        };
        toast('تم فتح معاينة طباعة المتصفح');
        printerService.printBrowser(testReceipt, {
          paperSize: form.paperSize,
          storeName: (settings.storeName as string) || 'سوبر بوس',
          storeAddress: settings.storeAddress as string,
          storePhone: settings.storePhone as string,
          currency: (settings.currency as string) || 'د.ج',
          invoiceFooter: settings.invoiceFooter as string,
        });
      } else {
        toast.error('الطباعة عبر هذا الوضع غير مدعومة مباشرة من المتصفح');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر إرسال أمر الطباعة';
      toast.error(`فشل أمر الطباعة: ${msg}`);
    } finally {
      setTestingPrint(false);
    }
  };

  const handleTestDrawer = async () => {
    if (form.printMode !== 'escpos_network') {
      toast('فتح الدرج من هذه الشاشة متاح فقط في وضع طابعة الشبكة');
      return;
    }

    setTestingDrawer(true);
    try {
      const res = await apiFetch<{ success: boolean; message?: string; error?: string }>(
        '/api/hardware/open-drawer',
        {
          method: 'POST',
          body: JSON.stringify({ ip: form.printerIp, port: form.printerPort }),
        }
      );
      if (res?.success) {
        toast.success(res?.message || 'تم إرسال إشارة فتح الدرج بنجاح');
      } else {
        toast.error(res?.error || res?.message || 'تعذر فتح الدرج عبر الشبكة');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر فتح درج النقود';
      toast.error(`فشل فتح الدرج: ${msg}`);
    } finally {
      setTestingDrawer(false);
    }
  };

  const handleTestConn = async () => {
    if (!form.printerIp) return;
    setTestingConn(true);
    try {
      const res = await apiFetch<{
        success: boolean;
        message?: string;
        error?: string;
        latencyMs?: number;
      }>('/api/hardware/test-connection', {
        method: 'POST',
        body: JSON.stringify({ ip: form.printerIp, port: form.printerPort }),
      });
      if (res?.success) {
        toast.success(res.message || 'تم الاتصال بالطابعة بنجاح');
      } else {
        toast.error(res?.error || res?.message || 'فشل الاتصال بالطابعة');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'تعذر الاتصال بالطابعة عبر الشبكة';
      toast.error(`فشل فحص الاتصال: ${msg}`);
    } finally {
      setTestingConn(false);
    }
  };

  const handlePairUsb = async () => {
    setPairingUsb(true);
    try {
      const res = await printerService.pairUsbPrinter();
      if (res.success) {
        setPairedUsbLabel(res.deviceName || 'طابعة USB متصلة');
        toast.success(`تم ربط الطابعة بنجاح: ${res.deviceName || 'طابعة USB'}`);
      } else {
        toast.error(res.error || 'تعذر ربط طابعة USB');
      }
    } finally {
      setPairingUsb(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6"
      dir="rtl"
    >
      <div className="mb-6 border-b border-slate-100 dark:border-slate-800 pb-4">
        <h2 className="text-xl font-black text-slate-800 dark:text-slate-100 mb-2">
          الأجهزة والطابعات
        </h2>
        <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed">
          قم بإعداد الطابعة الحرارية ودرج النقود وشاشة العميل وخصائص قارئ الباركود.
        </p>
      </div>

      <div className="space-y-8 max-w-2xl">
        {/* Paper Size */}
        <div>
          <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-3">
            حجم ورق الطباعة
          </label>
          <div className="grid grid-cols-3 gap-3">
            {(['58mm', '80mm', 'A4'] as const).map(size => (
              <button
                key={size}
                type="button"
                onClick={() => setForm(prev => ({ ...prev, paperSize: size }))}
                className={`py-3 rounded-xl font-bold text-sm transition-colors border ${
                  form.paperSize === size
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {size}
              </button>
            ))}
          </div>
        </div>

        {/* Print Mode */}
        <div>
          <label className="block text-sm font-bold text-slate-700 dark:text-slate-200 mb-3">
            وضع الطباعة
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { id: 'browser', label: 'طباعة المتصفح (عادي)' },
              { id: 'escpos_network', label: 'طابعة شبكة (LAN/WiFi)' },
              { id: 'escpos_usb', label: 'طابعة محلية (USB)' },
            ].map(mode => (
              <button
                key={mode.id}
                type="button"
                onClick={() =>
                  setForm(prev => ({
                    ...prev,
                    printMode: mode.id as 'browser' | 'escpos_network' | 'escpos_usb',
                  }))
                }
                className={`p-3 rounded-xl font-medium text-xs transition-colors border text-center ${
                  form.printMode === mode.id
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {/* Network Printer Settings */}
        {form.printMode === 'escpos_network' && (
          <div className="p-4 bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  IP الطابعة
                </label>
                <input
                  type="text"
                  value={form.printerIp}
                  onChange={e => setForm(prev => ({ ...prev, printerIp: e.target.value }))}
                  placeholder="192.168.1.100"
                  className="w-full bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-colors"
                  dir="ltr"
                />
              </div>
              <div className="col-span-1">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  المنفذ
                </label>
                <input
                  type="number"
                  value={form.printerPort}
                  onChange={e =>
                    setForm(prev => ({
                      ...prev,
                      printerPort: parseInt(e.target.value, 10) || 9100,
                    }))
                  }
                  className="w-full bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 text-slate-800 dark:text-slate-100 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-colors"
                  dir="ltr"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleTestConn}
              disabled={testingConn || !form.printerIp}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50"
            >
              <Wifi className="w-4 h-4" />
              {testingConn ? 'جاري الفحص...' : 'فحص الاتصال بالطابعة'}
            </button>
          </div>
        )}

        {/* USB Printer Pairing (WebUSB) */}
        {form.printMode === 'escpos_usb' && (
          <div className="p-4 bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 rounded-xl space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Usb className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  ربط طابعة الإيصالات الحرارية (WebUSB)
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  اضغط على «ربط طابعة USB» لمنح التطبيق إذن الوصول المباشر للطابعة، أو سيتم التحويل
                  تلقائياً إلى طباعة المتصفح في حال عدم وجود طابعة مربوطة.
                </p>
                {pairedUsbLabel && (
                  <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400 mt-1.5">
                    ✓ الطابعة المربوطة: {pairedUsbLabel}
                  </p>
                )}
              </div>
              <button
                type="button"
                data-testid="pair-usb-printer-btn"
                onClick={handlePairUsb}
                disabled={pairingUsb}
                className="shrink-0 inline-flex items-center gap-2 px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg transition-colors disabled:opacity-50"
              >
                <Usb className="w-4 h-4" />
                {pairingUsb ? 'جاري البحث...' : 'ربط طابعة USB'}
              </button>
            </div>
          </div>
        )}

        {/* Customer Facing Display Card */}
        <div className="bg-gradient-to-br from-indigo-50/70 to-blue-50/70 dark:from-indigo-950/40 dark:to-blue-950/40 border border-indigo-100 dark:border-indigo-900 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                شاشة العميل الإضافية (Customer Facing Display)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                عرض محتويات السلة والأسعار للزبون لحظياً عبر شاشة ثانية، أو جهاز لوحي (Tablet) متصل
                بالشبكة المحلية.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              data-testid="open-customer-display-btn"
              onClick={() => {
                posSounds.playAdd();
                window.open(
                  '/customer-display',
                  'CustomerDisplay',
                  'width=1024,height=768,menubar=no,toolbar=no'
                );
              }}
              className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              فتح شاشة العميل (نافذة مستقلة)
            </button>

            <button
              type="button"
              data-testid="pair-customer-display-btn"
              onClick={() => setShowPairModal(true)}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-indigo-700 dark:text-indigo-300 text-xs font-bold rounded-xl border border-indigo-200 dark:border-indigo-800 transition-colors"
            >
              <QrCode className="w-3.5 h-3.5" />
              إقران جهاز لوحي / هاتف (QR Code)
            </button>
          </div>
        </div>

        {/* ── Electronic Scale & Weight/Price Barcodes ── */}
        <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 rounded-xl">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                الميزان الإلكتروني وباركود الوزن والسعر
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                ضبط بادئات الباركود المتغير الصادر من موازين الباركود EAN-13 وقواعد التحقق.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                بادئات الوزن (بالغرام)
              </label>
              <input
                type="text"
                value={form.scaleWeightPrefixes}
                onChange={e => setForm(prev => ({ ...prev, scaleWeightPrefixes: e.target.value }))}
                placeholder="20,21,24,25,26,27,28,29"
                className="w-full text-xs font-mono px-3 py-2 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 outline-none"
                dir="ltr"
              />
              <span className="text-[10px] text-slate-400 mt-1 block">
                مفصولة بفواصل، مثال: 20, 21 (الكمية = الوزن / 1000)
              </span>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                بادئات السعر المضمن (بالدينار)
              </label>
              <input
                type="text"
                value={form.scalePricePrefixes}
                onChange={e => setForm(prev => ({ ...prev, scalePricePrefixes: e.target.value }))}
                placeholder="22,23"
                className="w-full text-xs font-mono px-3 py-2 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 outline-none"
                dir="ltr"
              />
              <span className="text-[10px] text-slate-400 mt-1 block">
                مفصولة بفواصل، مثال: 22, 23 (الكمية = القيمة / سعر الوحدة)
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              معامل قسمة السعر المضمّن في باركود الميزان (Scale Price Divisor)
            </label>
            <select
              data-testid="scale-price-divisor-select"
              value={form.scalePriceDivisor}
              onChange={e =>
                setForm(prev => ({
                  ...prev,
                  scalePriceDivisor: Math.max(1, Number(e.target.value) || 1),
                }))
              }
              className="w-full text-xs font-bold px-3 py-2 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 outline-none"
            >
              <option value={1}>÷ 1 — بالدينار مباشرة (مثال: 00150 = 150 د.ج)</option>
              <option value={100}>÷ 100 — بالسنتيم (مثال: 15000 = 150.00 د.ج)</option>
              <option value={10}>÷ 10 — بعشرات السنتيم (مثال: 01500 = 150.0 د.ج)</option>
            </select>
            <span className="text-[10px] text-slate-400 mt-1 block">
              اضبط هذا الخيار حسب برمجة الميزان الإلكتروني لديك لتفادي تضخّم السعر ×100، ويُزامن
              تلقائياً مع تطبيق الهاتف.
            </span>
          </div>

          <label className="flex items-center gap-3 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={form.scaleValidateChecksum}
              onChange={e =>
                setForm(prev => ({ ...prev, scaleValidateChecksum: e.target.checked }))
              }
              className="w-4 h-4 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <div>
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                التحقق الصارم من رقم التحقق (EAN-13 Checksum)
              </span>
              <p className="text-[11px] text-slate-400">
                رفض القراءات المشوشة أو الناقصة من الماسح الضوئي لحماية دقة الوزن والأسعار.
              </p>
            </div>
          </label>

          {/* Quick Barcode Inspector / Tester */}
          <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-xl space-y-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
              فحص وتجربة باركود ميزان تجريبي
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={scaleTestBarcode}
                onChange={e => setScaleTestBarcode(e.target.value)}
                placeholder="أدخل باركود ميزان مثلاً: 2100123005000"
                className="flex-1 text-xs font-mono px-3 py-1.5 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg outline-none focus:border-indigo-600"
                dir="ltr"
              />
              <button
                type="button"
                onClick={handleTestScaleBarcode}
                className="px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold rounded-lg border border-indigo-200 dark:border-indigo-800 transition-colors"
              >
                تفكيك
              </button>
            </div>
            {scaleTestResult && (
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 p-2 rounded-lg border border-slate-200 dark:border-slate-700">
                {scaleTestResult}
              </p>
            )}
          </div>
        </div>

        {/* ── LAN & Network Access ── */}
        <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 rounded-xl">
              <Network className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                الاتصال الشبكي المحلي (LAN Mode)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                السماح للهواتف وأجهزة التابلت وشاشات العرض بالاتصال بالبرنامج عبر شبكة المتجر
                (Wi-Fi).
              </p>
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={form.allowLan}
              onChange={e => setForm(prev => ({ ...prev, allowLan: e.target.checked }))}
              className="mt-0.5 w-4 h-4 text-emerald-600 rounded border-slate-300 dark:border-slate-600 focus:ring-emerald-500"
            />
            <div>
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                تفعيل الاستماع على الشبكة المحلية (0.0.0.0 / LAN)
              </span>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                عند التفعيل، يمكن لأجهزة نقاط البيع الفرعية وماسح الهاتف المساعد وتطبيق شاشة الزبون
                الاتصال مباشرة بعنوان IP الخاص بهذا الجهاز.
              </p>
            </div>
          </label>
        </div>

        {/* Switches */}
        <div className="space-y-4 pt-2">
          {/* Barcode Sound & Audio Studio Card */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3.5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="barcode-sound-checkbox"
                  checked={form.barcodeSound}
                  onChange={e => setForm(prev => ({ ...prev, barcodeSound: e.target.checked }))}
                  className="w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    صوت التنبيه عند مسح الباركود والمؤثرات الصوتية
                  </span>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    محرك صوت هجين مستدام (WebAudio + PCM WAV) يمنع ابتلاع النغمة على سماعات Windows.
                  </p>
                </div>
              </label>
              <button
                type="button"
                onClick={() => {
                  if (typeof posSounds.setProfile === 'function') {
                    posSounds.setProfile(form.soundProfile);
                  }
                  if (typeof posSounds.setVolume === 'function') {
                    posSounds.setVolume(form.soundVolume / 100);
                  }
                  if (typeof posSounds.playTestBeep === 'function') posSounds.playTestBeep();
                  else posSounds.playAdd();
                }}
                data-testid="test-barcode-sound-btn"
                className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 transition-colors shrink-0 flex items-center gap-1.5"
              >
                <Volume2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                تجربة الصوت
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  شخصية النغمة الصوتية
                </label>
                <select
                  data-testid="sound-profile-select"
                  value={form.soundProfile}
                  onChange={e => {
                    const nextProfile = e.target.value as SoundProfileId;
                    setForm(prev => ({ ...prev, soundProfile: nextProfile }));
                    if (typeof posSounds.setProfile === 'function') {
                      posSounds.setProfile(nextProfile);
                    }
                    if (typeof posSounds.setVolume === 'function') {
                      posSounds.setVolume(form.soundVolume / 100);
                    }
                    if (typeof posSounds.playTestBeep === 'function') posSounds.playTestBeep();
                    else posSounds.playAdd();
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  <option value="zebra-laser">ليزر سوبرماركت Zebra (2400Hz — موصى به)</option>
                  <option value="crystal-pos">نغمة كاشير بلورية مزدوجة</option>
                  <option value="industrial-warehouse">نغمة صناعية قوية للمستودع</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    شدة الصوت الافتراضية
                  </label>
                  <span
                    data-testid="sound-volume-value"
                    className="text-xs font-black font-mono text-indigo-600 dark:text-indigo-400"
                  >
                    {form.soundVolume}%
                  </span>
                </div>
                <input
                  type="range"
                  min={25}
                  max={100}
                  step={5}
                  data-testid="sound-volume-slider"
                  value={form.soundVolume}
                  onChange={e => {
                    const nextVol = Number(e.target.value);
                    setForm(prev => ({ ...prev, soundVolume: nextVol }));
                    if (typeof posSounds.setVolume === 'function') {
                      posSounds.setVolume(nextVol / 100);
                    }
                  }}
                  className="w-full accent-indigo-600"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  data-testid="test-sound-error-btn"
                  onClick={() => {
                    if (typeof posSounds.setProfile === 'function') {
                      posSounds.setProfile(form.soundProfile);
                    }
                    if (typeof posSounds.setVolume === 'function') {
                      posSounds.setVolume(form.soundVolume / 100);
                    }
                    if (typeof posSounds.playError === 'function') posSounds.playError();
                  }}
                  className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold hover:opacity-90"
                >
                  تجربة الخطأ
                </button>
                <button
                  type="button"
                  data-testid="test-sound-success-btn"
                  onClick={() => {
                    if (typeof posSounds.setProfile === 'function') {
                      posSounds.setProfile(form.soundProfile);
                    }
                    if (typeof posSounds.setVolume === 'function') {
                      posSounds.setVolume(form.soundVolume / 100);
                    }
                    if (typeof posSounds.playSuccess === 'function') posSounds.playSuccess();
                  }}
                  className="px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:opacity-90"
                >
                  تجربة تأكيد البيع
                </button>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                إن لم تسمع الصوت عند التجربة، تأكد في إعدادات صوت Windows أن المخرج ليس شاشة HDMI
                بلا سماعات.
              </span>
            </div>
          </div>

          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.autoPrintInvoice}
              onChange={e => setForm(prev => ({ ...prev, autoPrintInvoice: e.target.checked }))}
              className="w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
              طباعة الفاتورة تلقائياً عند الدفع
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.autoOpenDrawer}
              onChange={e => setForm(prev => ({ ...prev, autoOpenDrawer: e.target.checked }))}
              className="w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
              فتح درج النقود تلقائياً عند الدفع
            </span>
          </label>
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.arabicRasterMode}
              onChange={e => setForm(prev => ({ ...prev, arabicRasterMode: e.target.checked }))}
              className="mt-1 w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <div>
              <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
                طباعة النصوص العربية بنمط الرسوم النقطية (Bitmap Raster)
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                تفعيل المعالجة الرسومية للنصوص العربية لحل مشكلة الحروف المتقطعة أو المعكوسة وضمان
                توافق 100% مع كافة الطابعات الحرارية.
              </p>
            </div>
          </label>

          {form.printMode !== 'browser' && !form.arabicRasterMode && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>
                تنبيه: معظم الطابعات الحرارية تطبع النص العربي غير مشكّل في الوضع النصي المباشر.
                يُنصح بشدة بتفعيل <strong>«طباعة النصوص العربية بنمط الرسوم النقطية»</strong> أعلاه.
              </span>
            </div>
          )}
        </div>

        {/* Test Buttons */}
        <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={handleTestPrint}
            disabled={testingPrint}
            className="inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-bold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors border border-slate-200 dark:border-slate-700 disabled:opacity-50"
          >
            <Printer className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            {testingPrint ? 'جاري الطباعة...' : 'طباعة تجريبية'}
          </button>
          <button
            type="button"
            onClick={handleTestDrawer}
            disabled={testingDrawer || form.printMode !== 'escpos_network'}
            title={
              form.printMode !== 'escpos_network'
                ? 'فتح الدرج من هذه الشاشة متاح فقط في وضع طابعة الشبكة'
                : 'فتح درج النقود'
            }
            className="inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-bold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 transition-colors border border-slate-200 dark:border-slate-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Zap className="w-4 h-4 text-amber-500" />
            {testingDrawer ? 'جاري الفتح...' : 'فتح الدرج'}
          </button>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            type="submit"
            disabled={isSaving || !canEdit}
            className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-sm transition-colors disabled:opacity-50"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isSaving ? 'جاري الحفظ في الخادم...' : 'حفظ إعدادات الأجهزة'}
          </button>
        </div>
      </div>

      {/* Customer Display QR Pairing Modal */}
      <CustomerDisplayPairModal isOpen={showPairModal} onClose={() => setShowPairModal(false)} />
    </form>
  );
}
