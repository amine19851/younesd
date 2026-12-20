import { isSafeMobileTransportUrl } from './transportSecurity';

export type ParsedMobileQr =
  | {
      kind: 'pairing_v2';
      serverUrl: string;
      pairingCode: string;
      deviceId?: string;
      deviceName?: string;
    }
  | {
      kind: 'pairing_legacy';
      serverUrl: string;
      deviceId: string;
      token: string;
    }
  | {
      kind: 'server_url_only';
      serverUrl: string;
    }
  | {
      kind: 'rejected';
      reason: 'insecure_url' | 'apk_download_qr' | 'incomplete_pairing' | 'invalid_format';
      message: string;
    };

export function normalizeServerOriginUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!/^https?:\/\/.+/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function isPairingQrString(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  return (
    trimmed.includes('younespos-mobile-pairing') ||
    trimmed.includes('"pairingCode"') ||
    trimmed.includes('"pairing_code"')
  );
}

export function parseMobileQrPayload(rawInput: string): ParsedMobileQr {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    return { kind: 'rejected', reason: 'invalid_format', message: 'رمز QR فارغ.' };
  }

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as {
        type?: string;
        serverUrl?: string;
        url?: string;
        deviceId?: string;
        device_id?: string;
        deviceName?: string;
        device_name?: string;
        token?: string;
        apiToken?: string;
        pairingCode?: string;
        pairing_code?: string;
      };
      const rawUrl = (parsed.serverUrl || parsed.url || '').trim();
      const resolvedUrl = normalizeServerOriginUrl(rawUrl);
      const resolvedDevId = (parsed.deviceId || parsed.device_id || '').trim();
      const resolvedDevName = (parsed.deviceName || parsed.device_name || '').trim();
      const resolvedToken = (parsed.token || parsed.apiToken || '').trim();
      const resolvedPairingCode = (parsed.pairingCode || parsed.pairing_code || '').trim();

      if (resolvedUrl && !isSafeMobileTransportUrl(resolvedUrl)) {
        return {
          kind: 'rejected',
          reason: 'insecure_url',
          message: 'تم رفض رمز الاقتران: الرابط غير آمن (يُمنع HTTP خارج الشبكة المحلية).',
        };
      }

      if (resolvedUrl && resolvedPairingCode) {
        return {
          kind: 'pairing_v2',
          serverUrl: resolvedUrl,
          pairingCode: resolvedPairingCode,
          ...(resolvedDevId ? { deviceId: resolvedDevId } : {}),
          ...(resolvedDevName ? { deviceName: resolvedDevName } : {}),
        };
      }

      if (resolvedUrl && resolvedToken && resolvedDevId) {
        return {
          kind: 'pairing_legacy',
          serverUrl: resolvedUrl,
          deviceId: resolvedDevId,
          token: resolvedToken,
        };
      }

      return {
        kind: 'rejected',
        reason: 'incomplete_pairing',
        message: 'رمز QR الخاص بالاقتران غير مكتمل. أنشئ رمزاً جديداً من الحاسوب.',
      };
    } catch {
      return {
        kind: 'rejected',
        reason: 'invalid_format',
        message: 'تعذر قراءة محتوى رمز QR.',
      };
    }
  }

  if (/^https?:\/\//i.test(raw)) {
    let pathname = '';
    try {
      pathname = new URL(raw).pathname.toLowerCase();
    } catch {
      return { kind: 'rejected', reason: 'invalid_format', message: 'رابط غير صالح في رمز QR.' };
    }
    if (pathname.includes('/download-app') || pathname.endsWith('.apk')) {
      return {
        kind: 'rejected',
        reason: 'apk_download_qr',
        message:
          'هذا الرمز مخصص لتحميل التطبيق فقط وليس للاقتران. اختر تبويب «إقران هاتف فوري» على شاشة الحاسوب وامسح رمز الاقتران.',
      };
    }
    const origin = normalizeServerOriginUrl(raw);
    if (!origin) {
      return { kind: 'rejected', reason: 'invalid_format', message: 'رابط الخادم غير صالح.' };
    }
    if (!isSafeMobileTransportUrl(origin)) {
      return {
        kind: 'rejected',
        reason: 'insecure_url',
        message: 'يُمنع الاتصال عبر HTTP خارج الشبكة المحلية (LAN). استخدم HTTPS أو عنوان محلي.',
      };
    }
    return { kind: 'server_url_only', serverUrl: origin };
  }

  return { kind: 'rejected', reason: 'invalid_format', message: 'رمز QR غير معروف.' };
}
