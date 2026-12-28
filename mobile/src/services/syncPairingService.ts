import { useSettingsStore, type MobileScaleConfig } from '../store/settingsStore';
import { fetchJsonWithTimeout } from '../utils/fetchWithTimeout';
import { buildMobileAuthHeaders } from './mobileAuthHeaders';
import {
  clearMobileAuthFailure,
  handleMobileAuthHttpFailure,
  resolveOrGenerateDeviceId,
} from './mobileAuthGuard';
import { reconcileMobileDbEpoch } from './mobileEpochGuard';

export type VerifyConnectionResult = {
  ok: boolean;
  verified: boolean;
  status?: number;
  deviceName?: string;
  serverFingerprint?: string;
  dbEpoch?: string;
  authCode?: string;
  message: string;
};

export type ExchangePairingResult = {
  ok: boolean;
  deviceId?: string;
  deviceName?: string;
  token?: string;
  serverFingerprint?: string;
  dbEpoch?: string;
  code?: string;
  message: string;
};

export function isPermanentClientHttpError(status: number): boolean {
  return (
    status >= 400 &&
    status < 500 &&
    status !== 401 &&
    status !== 403 &&
    status !== 408 &&
    status !== 429
  );
}

export const verifyDeviceConnection = async (params?: {
  serverUrl?: string;
  apiToken?: string;
  deviceId?: string;
}): Promise<VerifyConnectionResult> => {
  const settings = useSettingsStore.getState();
  const targetUrl = (params?.serverUrl ?? settings.serverUrl ?? '').trim().replace(/\/+$/, '');
  const targetToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const targetDevId = (params?.deviceId ?? settings.deviceId ?? '').trim();

  if (!targetUrl) {
    return { ok: false, verified: false, message: 'يرجى إدخال رابط الخادم أولاً' };
  }
  if (!/^https?:\/\/.+/i.test(targetUrl)) {
    return {
      ok: false,
      verified: false,
      message: 'رابط الخادم يجب أن يبدأ بـ http:// أو https://',
    };
  }
  if (!targetToken || !targetDevId) {
    return {
      ok: false,
      verified: false,
      message: 'يرجى إدخال معرف الجهاز ورمز المصادقة (Token) لإتمام التحقق.',
    };
  }

  try {
    const { response: res, data: body } = await fetchJsonWithTimeout<{
      verified?: boolean;
      code?: string;
      serverFingerprint?: string;
      dbEpoch?: string;
      device?: { device_name?: string };
      error?: string;
    }>(
      `${targetUrl}/api/mobile/verify`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken: targetToken,
          deviceId: targetDevId,
          includeContentType: false,
        }),
      },
      8_000
    );

    if (res.ok && body?.verified === true) {
      clearMobileAuthFailure();
      const fp =
        typeof body.serverFingerprint === 'string' && body.serverFingerprint.trim()
          ? body.serverFingerprint.trim()
          : undefined;
      if (fp) {
        useSettingsStore.getState().setSettings({ serverFingerprint: fp });
      }
      if (body.dbEpoch) {
        await reconcileMobileDbEpoch(body.dbEpoch).catch(() => 'ignored');
      }
      return {
        ok: true,
        verified: true,
        status: res.status,
        deviceName: body.device?.device_name,
        ...(fp ? { serverFingerprint: fp } : {}),
        ...(body.dbEpoch ? { dbEpoch: body.dbEpoch } : {}),
        message: body.device?.device_name
          ? `✅ نجاح: الاتصال مصادق (${body.device.device_name})`
          : '✅ نجاح: الاتصال بالخادم سليم ومصادق',
      };
    }

    const authFail = handleMobileAuthHttpFailure(res.status, body);
    if (res.status === 401) {
      return {
        ok: false,
        verified: false,
        status: 401,
        authCode: authFail.authCode,
        message: `❌ ${authFail.message}`,
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        verified: false,
        status: 403,
        authCode: authFail.authCode,
        message: `❌ ${authFail.message}`,
      };
    }

    return {
      ok: false,
      verified: false,
      status: res.status,
      message: `❌ فشل التحقق: الخادم رد بالرمز (${res.status})`,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.message.includes('Timeout') ? ' (انتهت مهلة الاتصال)' : '';
    return {
      ok: false,
      verified: false,
      message: `❌ خطأ: تعذر الوصول إلى الخادم عبر الشبكة${reason}`,
    };
  }
};

export const pullMobileConfig = async (params?: {
  serverUrl?: string;
  apiToken?: string;
  deviceId?: string;
}): Promise<MobileScaleConfig | null> => {
  const settings = useSettingsStore.getState();
  const targetUrl = (params?.serverUrl ?? settings.serverUrl ?? '').trim().replace(/\/+$/, '');
  const targetToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const targetDevId = (params?.deviceId ?? settings.deviceId ?? '').trim();
  if (!targetUrl || !targetToken || !targetDevId) return null;

  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      dbEpoch?: string;
      config?: MobileScaleConfig & { dbEpoch?: string };
    }>(
      `${targetUrl}/api/mobile/config`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken: targetToken,
          deviceId: targetDevId,
          includeContentType: false,
        }),
      },
      8_000
    );
    if (!res.ok) {
      handleMobileAuthHttpFailure(res.status, data);
      return null;
    }
    clearMobileAuthFailure();
    const serverEpoch = data?.dbEpoch || data?.config?.dbEpoch;
    if (serverEpoch) {
      await reconcileMobileDbEpoch(serverEpoch).catch(() => 'ignored');
    }
    if (data?.success && data.config) {
      useSettingsStore.getState().setScaleConfig(data.config);
      return data.config;
    }
    return null;
  } catch {
    return null;
  }
};

export const exchangePairingCode = async (params: {
  serverUrl: string;
  pairingCode: string;
  deviceId?: string;
  deviceName?: string;
}): Promise<ExchangePairingResult> => {
  const cleanUrl = params.serverUrl.trim().replace(/\/+$/, '');
  const cleanCode = params.pairingCode.trim();
  if (!cleanUrl || !cleanCode) {
    return {
      ok: false,
      message: 'يرجى توفير رابط الخادم ورمز الاقتران المؤقت.',
    };
  }

  const targetDevId = resolveOrGenerateDeviceId(params.deviceId);
  const endpoint = `${cleanUrl}/api/mobile/pair/exchange`;
  try {
    const { response, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      device_id?: string;
      device_name?: string;
      token?: string;
      serverFingerprint?: string;
      dbEpoch?: string;
      error?: string;
    }>(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleanCode,
          device_id: targetDevId,
          ...(params.deviceName ? { device_name: params.deviceName } : {}),
        }),
      },
      10_000
    );

    if (!response.ok || !data?.success || !data.token) {
      const errCode = data?.code || '';
      const message =
        errCode === 'PAIRING_CODE_EXPIRED'
          ? 'انتهت صلاحية رمز الاقتران المؤقت (5 دقائق). أنشئ رمزاً جديداً من الحاسوب.'
          : errCode === 'PAIRING_CODE_ALREADY_USED'
            ? 'تم استخدام رمز الاقتران هذا مسبقاً؛ أنشئ رمزاً جديداً من الحاسوب.'
            : data?.error || `فشل استبدال رمز الاقتران (HTTP ${response.status})`;
      return {
        ok: false,
        code: errCode || undefined,
        message,
      };
    }

    const finalDevId = data.device_id || targetDevId;
    const fp =
      typeof data.serverFingerprint === 'string' && data.serverFingerprint.trim()
        ? data.serverFingerprint.trim()
        : undefined;
    useSettingsStore.getState().setSettings({
      serverUrl: cleanUrl,
      deviceId: finalDevId,
      apiToken: data.token,
      ...(fp ? { serverFingerprint: fp } : {}),
    });
    if (data.dbEpoch) {
      await reconcileMobileDbEpoch(data.dbEpoch).catch(() => 'ignored');
    }
    return {
      ok: true,
      deviceId: finalDevId,
      deviceName: data.device_name,
      token: data.token,
      ...(fp ? { serverFingerprint: fp } : {}),
      ...(data.dbEpoch ? { dbEpoch: data.dbEpoch } : {}),
      message: data.device_name
        ? `تم ربط الجهاز "${data.device_name}" بأمان.`
        : 'تم ربط الجهاز بالخادم بنجاح.',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'تعذر الوصول للخادم أثناء الاقتران.',
    };
  }
};
