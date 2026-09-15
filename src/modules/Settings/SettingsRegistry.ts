import { apiFetch } from '../../api/client';

export interface VersionedSetting<T> {
  schemaVersion: number;
  data: T;
  updatedAt?: string;
}

export const SettingsRegistry = {
  async getDomain<T>(domain: string): Promise<VersionedSetting<T> | null> {
    try {
      const res = await apiFetch<{ data: VersionedSetting<T> }>(`/api/settings/${domain}`);
      return res?.data ?? null;
    } catch {
      return null;
    }
  },
  async saveDomain<T>(domain: string, data: T): Promise<void> {
    await apiFetch(`/api/settings/${domain}`, {
      method: 'POST',
      body: JSON.stringify({ data }),
    });
  },
};
