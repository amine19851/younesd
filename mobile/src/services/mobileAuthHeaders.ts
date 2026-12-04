export interface MobileAuthHeaderInput {
  apiToken: string;
  deviceId?: string | null;
  includeContentType?: boolean;
}

/**
 * Builds consistent authentication headers for all mobile API requests,
 * including `x-device-id` required by `/api/phone/ocr` alongside bearer and device tokens.
 */
export function buildMobileAuthHeaders({
  apiToken,
  deviceId,
  includeContentType = true,
}: MobileAuthHeaderInput): Record<string, string> {
  const token = apiToken.trim();
  const resolvedDeviceId = (deviceId || '').trim() || 'device-expo-mobile';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'x-device-token': token,
    'x-device-id': resolvedDeviceId,
  };
  if (includeContentType) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}
