import React from 'react';
import { AlertCircle, Copy, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { MobileDevice } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { formatCountdown } from './mobileAuditUtils';

export interface PairedCredentialsState {
  device_id: string;
  device_name?: string;
  token?: string;
  pairingCode?: string;
  expiresAt?: number;
  serverUrl: string;
}

interface MobilePairingPanelProps {
  lanWarning: string | null;
  isEnablingLan: boolean;
  onEnableLanNow: () => void;
  onCheckNetworkStatus: () => void;
  networkCandidates: string[];
  selectedNetworkIp: string;
  networkPort: number;
  onSelectNetworkIp: (ip: string) => void;
  pairingDeviceName: string;
  onChangePairingDeviceName: (value: string) => void;
  pairingDeviceId: string;
  onChangePairingDeviceId: (value: string) => void;
  isRegisteringDevice: boolean;
  onRegisterDevice: (e: React.FormEvent) => void;
  pairedCredentials: PairedCredentialsState | null;
  pairingRemainingSec: number | null;
  devices: MobileDevice[];
  onRepairRevokedDevice: (device: MobileDevice) => void;
  onToggleDevice: (device: MobileDevice) => void;
  onRevokeDevice: (device: MobileDevice) => void;
}

export function MobilePairingPanel({
  lanWarning,
  isEnablingLan,
  onEnableLanNow,
  onCheckNetworkStatus,
  networkCandidates,
  selectedNetworkIp,
  networkPort,
  onSelectNetworkIp,
  pairingDeviceName,
  onChangePairingDeviceName,
  pairingDeviceId,
  onChangePairingDeviceId,
  isRegisteringDevice,
  onRegisterDevice,
  pairedCredentials,
  pairingRemainingSec,
  devices,
  onRepairRevokedDevice,
  onToggleDevice,
  onRevokeDevice,
}: MobilePairingPanelProps) {
  return (
    <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 shadow-sm space-y-5">
      {lanWarning && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{lanWarning}</span>
          </div>
          <div className="flex items-center gap-2">
            {Boolean(
              (
                window as unknown as {
                  electron?: { setNetworkConfig?: unknown };
                }
              ).electron?.setNetworkConfig
            ) && (
              <button
                type="button"
                disabled={isEnablingLan}
                onClick={onEnableLanNow}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition-colors disabled:opacity-50"
              >
                {isEnablingLan ? 'جاري التفعيل...' : 'تفعيل اتصال Wi-Fi (LAN) الآن'}
              </button>
            )}
            <button
              type="button"
              onClick={onCheckNetworkStatus}
              className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100 transition-colors"
            >
              فحص الشبكة مجدداً
            </button>
          </div>
        </div>
      )}

      {networkCandidates.length > 1 && (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-bold text-slate-700 dark:text-slate-200">
            اختر عنوان شبكة Wi-Fi المتصل بها الهاتف ({networkCandidates.length} شبكات متاحة):
          </span>
          <select
            aria-label="عنوان الشبكة المحلية لرمز QR"
            value={selectedNetworkIp}
            onChange={e => onSelectNetworkIp(e.target.value)}
            dir="ltr"
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-mono text-xs"
          >
            {networkCandidates.map(ip => (
              <option key={ip} value={ip}>
                http://{ip}:{networkPort || 3000}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <QrCode className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            إضافة وربط جهاز جوال جديد (QR Pairing)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            أدخل اسماً للجهاز ثم امسح رمز QR من داخل تطبيق الهاتف في شاشة «الإعدادات ← مسح رمز QR».
          </p>
        </div>
      </div>

      <form onSubmit={onRegisterDevice} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
        <div>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
            اسم الجهاز
          </label>
          <input
            type="text"
            value={pairingDeviceName}
            onChange={e => onChangePairingDeviceName(e.target.value)}
            placeholder="جهاز الجرد المحمول"
            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
            معرّف الجهاز (Device ID)
          </label>
          <input
            type="text"
            value={pairingDeviceId}
            onChange={e => onChangePairingDeviceId(e.target.value)}
            placeholder="device-expo-1"
            dir="ltr"
            className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={isRegisteringDevice}
          className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm transition-colors disabled:opacity-50"
        >
          {isRegisteringDevice ? 'جاري التوليد...' : 'توليد رمز الربط'}
        </button>
      </form>

      {pairedCredentials && (
        <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-col md:flex-row items-center gap-6">
          <div className="bg-white p-3 rounded-xl border border-slate-200 shrink-0">
            <QRCodeSVG
              value={JSON.stringify(
                pairedCredentials.pairingCode
                  ? {
                      type: 'younespos-mobile-pairing-v2',
                      serverUrl: pairedCredentials.serverUrl,
                      deviceId: pairedCredentials.device_id,
                      deviceName: pairedCredentials.device_name,
                      pairingCode: pairedCredentials.pairingCode,
                      expiresAt: pairedCredentials.expiresAt,
                    }
                  : {
                      type: 'younespos-mobile-pairing',
                      serverUrl: pairedCredentials.serverUrl,
                      deviceId: pairedCredentials.device_id,
                      token: pairedCredentials.token,
                    }
              )}
              size={140}
            />
          </div>
          <div className="flex-1 space-y-2 text-sm w-full">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-black text-emerald-800 dark:text-emerald-300">
                {pairedCredentials.pairingCode
                  ? 'رمز اقتران مؤقت (صالح لمدة 5 دقائق — لمرة واحدة)'
                  : 'الجهاز جاهز للربط! امسح رمز QR أعلاه من تطبيق الهاتف.'}
              </div>
              {pairingRemainingSec !== null && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-black ${
                    pairingRemainingSec > 0
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                  }`}
                  dir="ltr"
                >
                  {pairingRemainingSec > 0
                    ? `ينتهي خلال ${formatCountdown(pairingRemainingSec)}`
                    : 'منتهي الصلاحية'}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-bold">الرابط: </span>
              <span className="font-mono" dir="ltr">
                {pairedCredentials.serverUrl}
              </span>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <span className="font-bold">المعرّف: </span>
              <span className="font-mono" dir="ltr">
                {pairedCredentials.device_id}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="truncate">
                <span className="font-bold">
                  {pairedCredentials.pairingCode ? 'رمز الاقتران: ' : 'الرمز السري: '}
                </span>
                <span className="font-mono" dir="ltr">
                  {pairedCredentials.pairingCode || pairedCredentials.token}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const secretToCopy =
                    pairedCredentials.pairingCode || pairedCredentials.token || '';
                  void navigator.clipboard?.writeText(secretToCopy);
                  notify.success(
                    pairedCredentials.pairingCode
                      ? 'تم نسخ رمز الاقتران المؤقت'
                      : 'تم نسخ رمز المصادقة'
                  );
                }}
                className="p-1.5 bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-lg hover:bg-emerald-200 dark:hover:bg-emerald-800 shrink-0"
                title="نسخ التوكن"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {devices.length > 0 && (
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <h4 className="text-xs font-black text-slate-700 dark:text-slate-300">
            الأجهزة المقترنة ({devices.length})
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {devices.map(dev => {
              const isRevoked = Boolean(dev.is_revoked);
              return (
                <div
                  key={dev.device_id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                      {dev.device_name}
                    </div>
                    <div
                      className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate"
                      dir="ltr"
                    >
                      {dev.device_id}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {isRevoked
                        ? '🔴 ملغى — يتطلب إعادة ربط'
                        : dev.is_active
                          ? '🟢 نشط'
                          : '🟡 محظور'}
                      {dev.last_sync_at
                        ? ` • آخر مزامنة: ${new Date(dev.last_sync_at * 1000).toLocaleString('ar-DZ', { dateStyle: 'short', timeStyle: 'short' })}`
                        : ' • لم يزامن بعد'}
                      {dev.last_ip ? ` • IP: ${dev.last_ip}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isRevoked ? (
                      <button
                        type="button"
                        onClick={() => onRepairRevokedDevice(dev)}
                        className="px-2.5 py-1 rounded-lg font-bold bg-indigo-100 hover:bg-indigo-200 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 transition-colors"
                      >
                        إعادة ربط
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onToggleDevice(dev)}
                          className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                            dev.is_active
                              ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {dev.is_active ? 'حظر' : 'تفعيل'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRevokeDevice(dev)}
                          className="px-2.5 py-1 rounded-lg font-bold bg-rose-100 hover:bg-rose-200 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 transition-colors"
                        >
                          إلغاء
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
