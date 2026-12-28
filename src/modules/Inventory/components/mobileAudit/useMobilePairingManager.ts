import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { MobileAPI, getApiBase, apiFetch, type MobileDevice } from '../../../../api/client';
import { notify, notifyError } from '../../../../shared/notify';
import { generateDefaultDeviceId } from './mobileAuditUtils';
import type { PairedCredentialsState } from './MobilePairingPanel';

export function useMobilePairingManager() {
  const [showPairingPanel, setShowPairingPanel] = useState(false);
  const [pairingDeviceId, setPairingDeviceId] = useState(() => generateDefaultDeviceId());
  const [pairingDeviceName, setPairingDeviceName] = useState('جهاز الجرد المحمول');
  const [isRegisteringDevice, setIsRegisteringDevice] = useState(false);
  const [pairedCredentials, setPairedCredentials] = useState<PairedCredentialsState | null>(null);
  const [nowEpochSec, setNowEpochSec] = useState(() => Math.floor(Date.now() / 1000));
  const pairingRemainingSec = pairedCredentials?.expiresAt
    ? Math.max(0, pairedCredentials.expiresAt - nowEpochSec)
    : null;
  const [devices, setDevices] = useState<MobileDevice[]>([]);
  const [lanWarning, setLanWarning] = useState<string | null>(null);
  const [networkCandidates, setNetworkCandidates] = useState<string[]>([]);
  const [selectedNetworkIp, setSelectedNetworkIp] = useState<string>('');
  const [networkPort, setNetworkPort] = useState<number>(3000);
  const [isEnablingLan, setIsEnablingLan] = useState(false);

  useEffect(() => {
    if (!pairedCredentials?.expiresAt) return;
    const timer = window.setInterval(() => {
      setNowEpochSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pairedCredentials?.expiresAt]);

  const fetchDevices = useCallback(async () => {
    if (typeof MobileAPI.getDevices !== 'function') return;
    try {
      const res = await MobileAPI.getDevices();
      if (res?.success && Array.isArray(res.devices)) {
        setDevices(res.devices);
      }
    } catch {
      // non-fatal if role or mock omits devices list
    }
  }, []);

  const applyNetworkResponse = useCallback(
    (netRes?: {
      ip?: string;
      candidates?: string[];
      port?: number;
      boundHost?: string;
      allowLan?: boolean;
    }) => {
      if (!netRes) return;
      if (netRes.boundHost === '127.0.0.1') {
        setLanWarning(
          'تنبيه: الخادم مقيد حالياً على هذا الحاسوب فقط (127.0.0.1). لتوصيل الهواتف عبر Wi-Fi، فعّل خيار الشبكة المحلية (LAN) أدناه أو من الإعدادات ← الأجهزة.'
        );
      } else {
        setLanWarning(null);
      }
      if (typeof netRes.port === 'number' && Number.isFinite(netRes.port) && netRes.port > 0) {
        setNetworkPort(netRes.port);
      }
      const list = Array.isArray(netRes.candidates)
        ? netRes.candidates.filter(
            (ip): ip is string => typeof ip === 'string' && ip.trim().length > 0
          )
        : netRes.ip && netRes.ip !== 'localhost'
          ? [netRes.ip]
          : [];
      setNetworkCandidates(list);
      if (list.length > 0) {
        const fallbackIp = netRes.ip || list[0] || '';
        setSelectedNetworkIp(prev => (prev && list.includes(prev) ? prev : fallbackIp));
      }
    },
    []
  );

  const checkNetworkStatus = useCallback(async () => {
    if (typeof apiFetch !== 'function') return;
    try {
      const netRes = await apiFetch<{
        ip?: string;
        candidates?: string[];
        port?: number;
        boundHost?: string;
        allowLan?: boolean;
      }>('/api/system/network');
      applyNetworkResponse(netRes);
    } catch {
      // ignore if network check unavailable in test
    }
  }, [applyNetworkResponse]);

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
      notify.info('لتفعيل الشبكة المحلية، انتقل إلى الإعدادات ← الأجهزة ← تفعيل الشبكة المحلية.');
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
          // non-fatal if settings update fails after restart
        }
        notify.success('تم فتح الخادم على شبكة Wi-Fi المحلية بنجاح — يمكنك مسح رمز QR الآن');
        await checkNetworkStatus();
      } else {
        notify.error('تعذر تفعيل اتصال الشبكة المحلية (LAN)');
      }
    } catch (err) {
      notifyError(err, 'تعذر تفعيل اتصال الشبكة المحلية (LAN)');
    } finally {
      setIsEnablingLan(false);
    }
  };

  const handleRegisterDevice = async (e: FormEvent) => {
    e.preventDefault();
    const id = pairingDeviceId.trim();
    const name = pairingDeviceName.trim();
    if (!id || !name) {
      notify.info('يرجى إدخال معرف الجهاز واسمه أولاً');
      return;
    }
    setIsRegisteringDevice(true);
    try {
      let resolvedUrl = getApiBase();
      try {
        const netRes = await apiFetch<{
          ip?: string;
          candidates?: string[];
          port?: number;
          boundHost?: string;
          allowLan?: boolean;
        }>('/api/system/network');
        applyNetworkResponse(netRes);
        const preferredIp =
          (selectedNetworkIp &&
          Array.isArray(netRes?.candidates) &&
          netRes.candidates.includes(selectedNetworkIp)
            ? selectedNetworkIp
            : netRes?.ip) || selectedNetworkIp;
        if (
          preferredIp &&
          preferredIp !== 'localhost' &&
          (!resolvedUrl || resolvedUrl.includes('localhost') || resolvedUrl.includes('127.0.0.1'))
        ) {
          const port =
            netRes?.port && Number.isFinite(netRes.port)
              ? String(netRes.port)
              : window.location.port && window.location.port !== '5173'
                ? window.location.port
                : String(networkPort || 3000);
          resolvedUrl = `http://${preferredIp}:${port}`;
        }
      } catch {
        // Fallback to getApiBase / window origin
      }
      if (!resolvedUrl && typeof window !== 'undefined') {
        resolvedUrl = window.location.origin;
      }

      if (typeof MobileAPI.createPairingCode === 'function') {
        const pairRes = await MobileAPI.createPairingCode(id, name);
        if (pairRes?.success && pairRes.pairingCode) {
          setNowEpochSec(Math.floor(Date.now() / 1000));
          setPairedCredentials({
            device_id: pairRes.device_id,
            device_name: pairRes.device_name,
            pairingCode: pairRes.pairingCode,
            expiresAt: pairRes.expiresAt,
            serverUrl: resolvedUrl,
          });
          notify.success(`تم توليد رمز اقتران مؤقت صالح 5 دقائق للجهاز "${name}"`);
          setPairingDeviceId(generateDefaultDeviceId());
          void fetchDevices();
          return;
        }
      }

      const res = await MobileAPI.registerDevice(id, name);
      if (res && res.success) {
        setPairedCredentials({
          device_id: res.device_id,
          device_name: name,
          token: res.token,
          serverUrl: resolvedUrl,
        });
        notify.success(`تم تسجيل الجهاز "${name}" وتوليد رمز الربط`);
        setPairingDeviceId(generateDefaultDeviceId());
        void fetchDevices();
      }
    } catch (err) {
      notifyError(err, 'فشل تسجيل جهاز الجرد المحمول');
    } finally {
      setIsRegisteringDevice(false);
    }
  };

  const handleToggleDevice = async (device: MobileDevice) => {
    if (typeof MobileAPI.updateDevice !== 'function') return;
    try {
      const nextActive = !device.is_active;
      const res = await MobileAPI.updateDevice(device.device_id, { is_active: nextActive });
      if (res?.success) {
        setDevices(prev =>
          prev.map(d => (d.device_id === device.device_id ? { ...d, is_active: nextActive } : d))
        );
        notify.success(
          nextActive
            ? `تم إعادة تفعيل الجهاز "${device.device_name}"`
            : `تم حظر الجهاز "${device.device_name}" عن المزامنة`
        );
      }
    } catch (err) {
      const apiErr = err as { status?: unknown; payload?: { code?: unknown } | null };
      if (apiErr?.status === 409 && apiErr?.payload?.code === 'DEVICE_REVOKED_REPAIR_REQUIRED') {
        notify.warning(
          `الجهاز "${device.device_name}" ملغى نهائياً — اضغط "إعادة ربط" لتوليد رمز اقتران جديد.`
        );
        void fetchDevices();
        return;
      }
      notifyError(err, 'تعذر تحديث حالة الجهاز');
    }
  };

  const handleRevokeDevice = async (device: MobileDevice) => {
    if (typeof MobileAPI.revokeDevice !== 'function') return;
    const confirmed = await notify.confirm(
      `هل أنت متأكد من إلغاء صلاحية الجهاز "${device.device_name}" (${device.device_id})؟ سيتوقف الهاتف فوراً عن المزامنة حتى إعادة ربطه.`
    );
    if (!confirmed) return;
    try {
      const res = await MobileAPI.revokeDevice(device.device_id);
      if (res?.success) {
        notify.success(`تم إلغاء صلاحية الجهاز "${device.device_name}"`);
        void fetchDevices();
      }
    } catch (err) {
      notifyError(err, 'تعذر إلغاء صلاحية الجهاز');
    }
  };

  return {
    showPairingPanel,
    setShowPairingPanel,
    pairingDeviceId,
    setPairingDeviceId,
    pairingDeviceName,
    setPairingDeviceName,
    isRegisteringDevice,
    pairedCredentials,
    setPairedCredentials,
    pairingRemainingSec,
    devices,
    setDevices,
    lanWarning,
    networkCandidates,
    selectedNetworkIp,
    setSelectedNetworkIp,
    networkPort,
    isEnablingLan,
    fetchDevices,
    applyNetworkResponse,
    checkNetworkStatus,
    handleEnableLanNow,
    handleRegisterDevice,
    handleToggleDevice,
    handleRevokeDevice,
  };
}
