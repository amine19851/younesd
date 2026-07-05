export function getMobileAppUrl(): string {
  const env = import.meta.env.VITE_MOBILE_APP_URL as string | undefined;
  if (env && env.trim()) return env.trim();
  const host = window.location.hostname || '127.0.0.1';
  return `http://${host}:5174/`;
}
