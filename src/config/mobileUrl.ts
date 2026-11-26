export function getMobileAppUrl(lanIp?: string, apiPort?: number): string {
  const env = import.meta.env.VITE_MOBILE_APP_URL as string | undefined;
  if (env && env.trim()) {
    const trimmed = env.trim();
    if (!lanIp) return trimmed;
    try {
      const parsed = new URL(trimmed);
      parsed.hostname = lanIp;
      return parsed.toString();
    } catch {
      return trimmed;
    }
  }
  const host = lanIp || window.location.hostname || '127.0.0.1';
  const configuredPort = (import.meta.env.VITE_MOBILE_APP_PORT as string | undefined)?.trim();
  const winPort = window.location.port;
  const port =
    configuredPort || (apiPort && winPort && winPort !== '5173' ? String(apiPort) : '5174');
  return `http://${host}:${port}/`;
}
