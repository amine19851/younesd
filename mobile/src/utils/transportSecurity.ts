/**
 * Application-layer transport security guard for YounesPOS Mobile.
 *
 * Android's network_security_config.xml does not support wildcard/CIDR IP ranges
 * (e.g. 192.168.0.0/16), so Android manifests must keep usesCleartextTraffic=true
 * for local store LAN servers. This guard enforces at the app layer that cleartext
 * `http://` is permitted ONLY for local/private network hosts (RFC1918, loopback,
 * link-local, Tailscale/CGNAT, and `.local` mDNS), while public internet hosts
 * MUST use `https://`.
 */

const PRIVATE_LAN_HTTP_RE =
  /^http:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}|127\.0\.0\.1|localhost|\[::1\]|[\w-]+\.local)(:\d+)?(\/|$)/i;

export function isSafeMobileTransportUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://')) return true;
  if (!lower.startsWith('http://')) return false;
  return PRIVATE_LAN_HTTP_RE.test(lower);
}

export function assertSafeMobileTransportUrl(rawUrl: string): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!isSafeMobileTransportUrl(trimmed)) {
    throw new Error(
      'INSECURE_PUBLIC_HTTP_BLOCKED: يُمنع إرسال رمز المصادقة عبر HTTP إلى عنوان خارج الشبكة المحلية (LAN)؛ استخدم HTTPS أو عنوان شبكة محلية.'
    );
  }
  return trimmed;
}
