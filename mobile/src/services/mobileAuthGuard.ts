export type MobileAuthErrorStatus = 'revoked' | 'blocked' | 'invalid' | 'mismatch';

export interface MobileAuthErrorState {
  status: MobileAuthErrorStatus;
  code: string;
  message: string;
  occurredAt: number;
}

export interface MobileAuthFailureResult {
  handled: boolean;
  authCode?: string;
  status?: MobileAuthErrorStatus;
  message: string;
}

export interface MobileAuthErrorSink {
  onRevoked: (state: MobileAuthErrorState) => void;
  onAuthError: (state: MobileAuthErrorState) => void;
  onClearAuthError: () => void;
}

let registeredSink: MobileAuthErrorSink | null = null;

export function registerMobileAuthErrorSink(sink: MobileAuthErrorSink): void {
  registeredSink = sink;
}

function generateRandomHex(length: number): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(Math.ceil(length / 2));
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, length);
  }
  return Math.random()
    .toString(36)
    .replace(/[^a-z0-9]/gi, '')
    .slice(0, length)
    .padEnd(length, '0');
}

export function resolveOrGenerateDeviceId(existingDeviceId?: string | null): string {
  const trimmed = (existingDeviceId || '').trim();
  if (trimmed) return trimmed;
  return `device-expo-${generateRandomHex(6)}`;
}

export function classifyMobileAuthFailure(
  statusCode: number,
  body?: { code?: string; error?: string } | null
): MobileAuthFailureResult {
  if (statusCode !== 401 && statusCode !== 403) {
    return {
      handled: false,
      message: body?.error || `فشل الطلب من الخادم (HTTP ${statusCode})`,
    };
  }

  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (code.startsWith('AI_')) {
    return {
      handled: false,
      message: body?.error || 'خدمة الذكاء الاصطناعي غير مهيأة حالياً في الحاسوب.',
    };
  }
  if (code === 'DEVICE_REVOKED') {
    return {
      handled: true,
      authCode: code,
      status: 'revoked',
      message:
        'تم إلغاء صلاحية هذا الجهاز من الحاسوب. أعد مسح رمز الاقتران من شاشة الإعدادات — بيانات الجرد المعلقة لم تضَع.',
    };
  }
  if (code === 'DEVICE_BLOCKED') {
    return {
      handled: true,
      authCode: code,
      status: 'blocked',
      message:
        'هذا الجهاز محظور مؤقتاً من الإدارة. بيانات الجرد المحفوظة على الهاتف لم تتأثر.',
    };
  }
  if (code === 'DEVICE_ID_MISMATCH') {
    return {
      handled: true,
      authCode: code,
      status: 'mismatch',
      message: 'تعارض في معرف الجهاز أثناء المصادقة؛ تحقق من إعدادات الربط.',
    };
  }
  if (code === 'DEVICE_NOT_REGISTERED') {
    return {
      handled: true,
      authCode: code,
      status: 'revoked',
      message:
        'هذا الجهاز غير مسجل في الخادم (ربما تمت إعادة تهيئة الحاسوب للانطلاق) — يرجى إعادة مسح رمز الاقتران من الحاسوب.',
    };
  }

  if (statusCode === 401) {
    return {
      handled: true,
      authCode: code || 'INVALID_DEVICE_CREDENTIALS',
      status: 'invalid',
      message: 'رمز المصادقة غير صالح (401)؛ تحقق من الإعدادات أو أعد الاقتران.',
    };
  }

  return {
    handled: true,
    authCode: code || 'DEVICE_FORBIDDEN',
    status: 'blocked',
    message: 'الجهاز غير مصرح له أو محظور (403). بيانات الجرد المحفوظة محلياً بأمان.',
  };
}

export function handleMobileAuthHttpFailure(
  statusCode: number,
  body?: { code?: string; error?: string } | null
): MobileAuthFailureResult {
  const result = classifyMobileAuthFailure(statusCode, body);
  if (!result.handled || !registeredSink) return result;

  const state: MobileAuthErrorState = {
    status: result.status || 'invalid',
    code: result.authCode || 'AUTH_ERROR',
    message: result.message,
    occurredAt: Date.now(),
  };

  if (state.status === 'revoked') {
    registeredSink.onRevoked(state);
  } else {
    registeredSink.onAuthError(state);
  }
  return result;
}

export function clearMobileAuthFailure(): void {
  registeredSink?.onClearAuthError();
}
