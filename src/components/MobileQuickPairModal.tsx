import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  QrCode,
  RefreshCcw,
  ShieldCheck,
  Smartphone,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { MobileAPI, apiFetch, getApiBase } from '../api/client';
import { notify, notifyError } from '../shared/notify';
import {
  formatCountdown,
  generateDefaultDeviceId,
} from '../modules/Inventory/components/mobileAudit/mobileAuditUtils';

interface NetworkInfoPayload {
  ip?: string;
  candidates?: string[];
  port?: number;
  boundHost?: string;
  allowLan?: boolean;
  apkAvailable?: boolean;
  apkMeta?: {
    sizeBytes?: number | null;
    updatedAt?: string | null;
  } | null;
  lanSelfProbeOk?: boolean | null;
  firewallHint?: string | null;
}

interface PairedEventDetail {
  device_id?: string;
  device_name?: string;
  pairedAt?: number;
}

interface MobileQuickPairModalProps {
  isOpen: boolean;
  onClose: () => void;
  userRole?: string;
  closeLabel: string;
  onOpenSettings: () => void;
  onOpenMobileAudit: () => void;
}

export function MobileQuickPairModal({
  isOpen,
  onClose,
  userRole,
  closeLabel,
  onOpenSettings,
  onOpenMobileAudit,
}: MobileQuickPairModalProps) {
  const isAdmin = userRole === 'admin';
  const [modalTab, setModalTab] = useState<'pair' | 'download'>('pair');
  const [netInfo, setNetInfo] = useState<NetworkInfoPayload | null>(null);
  const [selectedIp, setSelectedIp] = useState<string>('');
  const [isEnablingLan, setIsEnablingLan] = useState(false);
  const [isAttachingApk, setIsAttachingApk] = useState(false);

  const [deviceName, setDeviceName] = useState('هاتف الجرد والمستودع');
  const [isGenerating, setIsGenerating] = useState(false);
  const [pairingData, setPairingData] = useState<{
    device_id: string;
    device_name: string;
    pairingCode: string;
    expiresAt: number;
  } | null>(null);
  const [nowEpochSec, setNowEpochSec] = useState(() => Math.floor(Date.now() / 1000));
  const [pairedSuccessName, setPairedSuccessName] = useState<string | null>(null);

  const fetchNetwork = useCallback(async () => {
    try {
      const res = await apiFetch<NetworkInfoPayload>('/api/system/network');
      if (!res) return;
      setNetInfo(res);
      const list = Array.isArray(res.candidates)
        ? res.candidates.filter(
            (ip): ip is string => typeof ip === 'string' && ip.trim().length > 0
          )
        : res.ip && res.ip !== 'localhost' && res.ip !== '127.0.0.1'
          ? [res.ip]
          : [];
      if (list.length > 0) {
        const defaultIp = (res.ip && list.includes(res.ip) ? res.ip : list[0]) ?? '';
        setSelectedIp(prev => (prev && list.includes(prev) ? prev : defaultIp));
      }
    } catch {
      // ignore if network check unavailable
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void apiFetch<NetworkInfoPayload>('/api/system/network')
      .then(res => {
        if (!active || !res) return;
        setPairedSuccessName(null);
        setModalTab('pair');
        setNetInfo(res);
        const list = Array.isArray(res.candidates)
          ? res.candidates.filter(
              (ip): ip is string => typeof ip === 'string' && ip.trim().length > 0
            )
          : res.ip && res.ip !== 'localhost' && res.ip !== '127.0.0.1'
            ? [res.ip]
            : [];
        if (list.length > 0) {
          const defaultIp = (res.ip && list.includes(res.ip) ? res.ip : list[0]) ?? '';
          setSelectedIp(prev => (prev && list.includes(prev) ? prev : defaultIp));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !pairingData?.expiresAt) return;
    const timer = window.setInterval(() => {
      setNowEpochSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, pairingData?.expiresAt]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePaired = (event: Event) => {
      const detail = (event as CustomEvent<PairedEventDetail | undefined>).detail;
      if (!detail?.device_id) return;
      if (!pairingData || detail.device_id === pairingData.device_id) {
        const displayName = detail.device_name || detail.device_id;
        setPairedSuccessName(displayName);
        setPairingData(null);
        notify.success(`تم ربط الهاتف "${displayName}" بنجاح!`);
      }
    };
    window.addEventListener('mobile-device-paired', handlePaired);
    return () => window.removeEventListener('mobile-device-paired', handlePaired);
  }, [isOpen, pairingData]);

  const port = netInfo?.port && Number.isFinite(netInfo.port) ? netInfo.port : 3000;
  const candidates = Array.isArray(netInfo?.candidates)
    ? netInfo.candidates.filter(Boolean)
    : selectedIp
      ? [selectedIp]
      : [];
  const resolvedIp = selectedIp || (netInfo?.ip && netInfo.ip !== 'localhost' ? netInfo.ip : '');
  const resolvedServerUrl = resolvedIp ? `http://${resolvedIp}:${port}` : getApiBase();
  const apkDownloadUrl = `${resolvedServerUrl.replace(/\/+$/, '')}/download-app`;
  const isLanDisabled = netInfo?.boundHost === '127.0.0.1';
  const remainingSec = pairingData?.expiresAt
    ? Math.max(0, pairingData.expiresAt - nowEpochSec)
    : null;

  const hasElectronNetworkControl = Boolean(
    typeof window !== 'undefined' &&
    (
      window as unknown as {
        electron?: { setNetworkConfig?: unknown };
      }
    ).electron?.setNetworkConfig
  );

  const hasElectronApkAttach = Boolean(
    isAdmin &&
    typeof window !== 'undefined' &&
    (
      window as unknown as {
        electron?: { attachMobileApk?: unknown };
      }
    ).electron?.attachMobileApk
  );

  const handleAttachApk = async () => {
    const electronApi = (
      window as unknown as {
        electron?: {
          attachMobileApk?: () => Promise<{
            success?: boolean;
            cancelled?: boolean;
            sizeBytes?: number;
            updatedAt?: string;
          }>;
        };
      }
    ).electron;
    if (!electronApi || typeof electronApi.attachMobileApk !== 'function' || isAttachingApk) {
      return;
    }
    setIsAttachingApk(true);
    try {
      const res = await electronApi.attachMobileApk();
      if (res?.cancelled) {
        return;
      }
      if (res?.success) {
        notify.success('تم إرفاق حزمة YounesPOS.apk وحفظها بشكل دائم على الخادم بنجاح');
        await fetchNetwork();
      } else {
        notify.error('تعذر إرفاق ملف YounesPOS.apk');
      }
    } catch (err) {
      notifyError(err, 'تعذر إرفاق ملف YounesPOS.apk — تأكد من أنه ملف أندرويد APK صالح');
    } finally {
      setIsAttachingApk(false);
    }
  };

  const formattedApkSizeMb =
    typeof netInfo?.apkMeta?.sizeBytes === 'number' && netInfo.apkMeta.sizeBytes > 0
      ? `${(netInfo.apkMeta.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : null;

  const formattedApkUpdatedAt = (() => {
    const raw = netInfo?.apkMeta?.updatedAt;
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    try {
      return d.toLocaleDateString('ar-DZ', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return raw.slice(0, 16).replace('T', ' ');
    }
  })();

  const handleEnableLanNow = async () => {
    const electronApi = (
      window as unknown as {
        electron?: {
          setNetworkConfig?: (cfg: {
            allowLan: boolean;
            restartBackend?: boolean;
          }) => Promise<{ success?: boolean; allowLan?: boolean; cancelled?: boolean }>;
        };
      }
    ).electron;
    if (!electronApi || typeof electronApi.setNetworkConfig !== 'function') {
      onClose();
      onOpenSettings();
      return;
    }
    setIsEnablingLan(true);
    try {
      const res = await electronApi.setNetworkConfig({ allowLan: true, restartBackend: true });
      if (res?.cancelled) {
        notify.info('تم إلغاء تفعيل الشبكة المحلية');
        return;
      }
      if (res?.success && res?.allowLan) {
        try {
          await apiFetch('/api/settings', {
            method: 'POST',
            body: JSON.stringify({ allowLan: true }),
          });
        } catch {
          // non-fatal
        }
        notify.success('تم فتح الخادم على شبكة Wi-Fi المحلية بنجاح');
        await fetchNetwork();
      } else {
        notify.error('تعذر تفعيل الاتصال الشبكي (LAN)');
      }
    } catch (err) {
      notifyError(err, 'تعذر تفعيل الاتصال الشبكي (LAN)');
    } finally {
      setIsEnablingLan(false);
    }
  };

  const handleGeneratePairingQr = async () => {
    if (!isAdmin || isGenerating) return;
    const cleanName = deviceName.trim() || 'هاتف الجرد والمستودع';
    const devId = generateDefaultDeviceId();
    setIsGenerating(true);
    setPairedSuccessName(null);
    try {
      const res = await MobileAPI.createPairingCode(devId, cleanName);
      if (res?.success && res.pairingCode) {
        setNowEpochSec(Math.floor(Date.now() / 1000));
        setPairingData({
          device_id: res.device_id,
          device_name: res.device_name || cleanName,
          pairingCode: res.pairingCode,
          expiresAt: res.expiresAt,
        });
      } else {
        notify.error('تعذر توليد رمز الاقتران المؤقت');
      }
    } catch (err) {
      notifyError(err, 'تعذر توليد رمز الاقتران المؤقت');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[9999] bg-white/80 dark:bg-slate-950/80 backdrop-blur-xl flex items-center justify-center p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ scale: 0.92, y: 18 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.92, y: 18 }}
            onClick={e => e.stopPropagation()}
            dir="rtl"
            className="bg-white dark:bg-slate-900 p-6 rounded-[28px] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.18)] border border-slate-200 dark:border-slate-800 flex flex-col items-center relative max-w-md w-full max-h-[92vh] overflow-y-auto"
          >
            <button
              type="button"
              aria-label={closeLabel}
              onClick={onClose}
              className="absolute top-4 left-4 p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-full transition-all"
            >
              <X size={20} />
            </button>

            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-600 to-emerald-500 flex items-center justify-center text-white mb-3 shadow-lg shadow-indigo-500/20">
              <Smartphone size={24} />
            </div>

            <h2 className="text-lg font-black text-slate-800 dark:text-slate-100 text-center">
              توصيل تطبيق الهاتف (YounesPOS Mobile)
            </h2>

            {/* Two Clear Non-Conflicting Tabs */}
            <div className="mt-3 w-full grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setModalTab('pair')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  modalTab === 'pair'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                }`}
              >
                <QrCode size={14} />
                إقران هاتف فوري
              </button>
              <button
                type="button"
                onClick={() => setModalTab('download')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  modalTab === 'download'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                }`}
              >
                <Download size={14} />
                تحميل التطبيق APK
              </button>
            </div>

            {/* LAN Disabled Guard */}
            {isLanDisabled && (
              <div className="mt-3 w-full p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl text-xs font-bold text-amber-900 dark:text-amber-200 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>
                    الخادم مقيد حالياً على هذا الحاسوب فقط (127.0.0.1). فعّل الشبكة المحلية أولاً
                    ليتمكن الهاتف من الاتصال عبر Wi-Fi.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {hasElectronNetworkControl ? (
                    <button
                      type="button"
                      disabled={isEnablingLan}
                      onClick={() => void handleEnableLanNow()}
                      className="flex-1 py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold transition-colors disabled:opacity-50"
                    >
                      {isEnablingLan ? 'جاري التفعيل...' : 'تفعيل اتصال Wi-Fi (LAN) الآن'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSettings();
                      }}
                      className="flex-1 py-1.5 px-3 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold transition-colors"
                    >
                      فتح الإعدادات
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Multi-NIC IP Selector */}
            {candidates.length > 1 && (
              <div className="mt-3 w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  اختر عنوان شبكة Wi-Fi المتصل بها الهاتف:
                </label>
                <select
                  aria-label="عنوان الشبكة المحلية لرمز الاقتران"
                  value={selectedIp}
                  onChange={e => setSelectedIp(e.target.value)}
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono text-xs"
                >
                  {candidates.map(ip => (
                    <option key={ip} value={ip}>
                      http://{ip}:{port}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {modalTab === 'pair' ? (
              <div className="mt-3 w-full space-y-3">
                {pairedSuccessName ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-center space-y-2">
                    <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
                    <p className="text-sm font-black text-emerald-900 dark:text-emerald-200">
                      تم ربط الهاتف «{pairedSuccessName}» بنجاح!
                    </p>
                    <p className="text-xs text-emerald-700 dark:text-emerald-300">
                      بدأ الهاتف الآن سحب الكتالوج للعمل أوفلاين. يمكنك ربط هاتف آخر أو إغلاق
                      النافذة.
                    </p>
                    <button
                      type="button"
                      onClick={() => setPairedSuccessName(null)}
                      className="mt-1 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                    >
                      ربط هاتف آخر
                    </button>
                  </div>
                ) : pairingData ? (
                  <div className="flex flex-col items-center p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-indigo-200 dark:border-indigo-800 space-y-3">
                    <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
                      <QRCodeSVG
                        value={JSON.stringify({
                          type: 'younespos-mobile-pairing-v2',
                          serverUrl: resolvedServerUrl,
                          deviceId: pairingData.device_id,
                          deviceName: pairingData.device_name,
                          pairingCode: pairingData.pairingCode,
                          expiresAt: pairingData.expiresAt,
                        })}
                        size={176}
                        level="M"
                      />
                    </div>
                    <div className="w-full flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        امسح من داخل تطبيق الهاتف
                      </span>
                      {remainingSec !== null && (
                        <span
                          dir="ltr"
                          className={`px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${
                            remainingSec > 0
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                          }`}
                        >
                          {remainingSec > 0 ? formatCountdown(remainingSec) : 'منتهي'}
                        </span>
                      )}
                    </div>
                    <p
                      className="text-[11px] font-mono text-indigo-700 dark:text-indigo-300"
                      dir="ltr"
                    >
                      {resolvedServerUrl} • {pairingData.pairingCode}
                    </p>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => void handleGeneratePairingQr()}
                      className="w-full py-2 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <RefreshCcw size={13} />
                      توليد رمز جديد
                    </button>
                  </div>
                ) : isAdmin ? (
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      ولّد رمز اقتران مؤقت (صالح 5 دقائق لمرة واحدة) ثم امسحه مباشرة من شاشة الترحيب
                      أو الماسح أو الإعدادات في تطبيق الهاتف.
                    </p>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                        اسم الهاتف / العامل
                      </label>
                      <input
                        type="text"
                        value={deviceName}
                        onChange={e => setDeviceName(e.target.value)}
                        placeholder="مثال: هاتف جرد المستودع 1"
                        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-xs text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => void handleGeneratePairingQr()}
                      className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-50"
                    >
                      <QrCode size={15} />
                      {isGenerating ? 'جاري توليد الرمز...' : 'توليد رمز الاقتران QR الآن'}
                    </button>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 text-center space-y-2">
                    <ShieldCheck className="w-8 h-8 text-indigo-500 mx-auto" />
                    <p className="font-bold">
                      توليد رمز إقران جهاز جديد محصور بحساب المدير (Admin).
                    </p>
                  </div>
                )}

                {netInfo?.firewallHint && !isLanDisabled && (
                  <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 text-[11px] text-sky-900 dark:text-sky-200 flex items-start gap-2">
                    <Wifi className="w-4 h-4 shrink-0 mt-0.5 text-sky-600" />
                    <span>{netInfo.firewallHint}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-3 w-full space-y-3 text-center">
                {netInfo?.apkAvailable ? (
                  <div className="flex flex-col items-center p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-emerald-200 dark:border-emerald-800 space-y-2.5">
                    <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                      امسح هذا الرمز بكاميرا الهاتف العادية (أو المتصفح) لتحميل ملف YounesPOS.apk
                      عبر Wi-Fi:
                    </p>
                    <div className="bg-white p-3 rounded-2xl border border-slate-200">
                      <QRCodeSVG value={apkDownloadUrl} size={172} level="M" />
                    </div>
                    <p
                      className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 break-all"
                      dir="ltr"
                    >
                      {apkDownloadUrl}
                    </p>
                    {(formattedApkSizeMb || formattedApkUpdatedAt) && (
                      <div className="w-full flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {formattedApkSizeMb && (
                          <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">
                            الحجم: {formattedApkSizeMb}
                          </span>
                        )}
                        {formattedApkUpdatedAt && (
                          <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                            آخر تحديث: {formattedApkUpdatedAt}
                          </span>
                        )}
                      </div>
                    )}
                    {hasElectronApkAttach && (
                      <button
                        type="button"
                        disabled={isAttachingApk}
                        onClick={() => void handleAttachApk()}
                        className="w-full mt-1 py-2 px-3 rounded-xl bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        <Upload size={14} />
                        {isAttachingApk ? 'جاري تحديث الحزمة...' : 'تحديث ملف YounesPOS.apk'}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2.5">
                    <p className="font-bold">حزمة YounesPOS.apk غير مرفقة في مجلد الخادم حالياً.</p>
                    <p className="text-[11px] leading-relaxed">
                      يمكنك إرفاق ملف <span className="font-mono">YounesPOS.apk</span> مباشرة ليُحفظ
                      بشكل دائم وينجو من تحديثات الحاسوب، أو نقله يدوياً عبر كابل USB ثم العودة
                      لتبويب «إقران هاتف فوري».
                    </p>
                    {hasElectronApkAttach && (
                      <button
                        type="button"
                        disabled={isAttachingApk}
                        onClick={() => void handleAttachApk()}
                        className="w-full py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-50"
                      >
                        <Upload size={15} />
                        {isAttachingApk
                          ? 'جاري إرفاق الحزمة...'
                          : 'اختيار ملف YounesPOS.apk وإرفاقه بالخادم'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="mt-4 w-full pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-bold">عنوان الخادم المحلي:</span>
                <span
                  className="font-mono font-bold text-indigo-600 dark:text-indigo-400"
                  dir="ltr"
                >
                  {resolvedServerUrl}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMobileAudit();
                }}
                className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors"
              >
                فتح إدارة الأجهزة المربوطة ومراجعة جرد الهاتف
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
