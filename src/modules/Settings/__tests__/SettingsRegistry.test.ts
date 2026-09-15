import { describe, it, expect, vi } from 'vitest';
import { SettingsRegistry } from '../SettingsRegistry';
import { apiFetch } from '../../../api/client';

vi.mock('../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

describe('SettingsRegistry', () => {
  it('getDomain calls apiFetch and returns data', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ data: { schemaVersion: 1, data: { test: 123 } } });
    const res = await SettingsRegistry.getDomain('test.domain');
    expect(res).toEqual({ schemaVersion: 1, data: { test: 123 } });
  });

  it('getDomain handles errors gracefully', async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error('Network error'));
    const res = await SettingsRegistry.getDomain('test.domain');
    expect(res).toBeNull();
  });

  it('saveDomain calls apiFetch with POST', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({ success: true });
    await SettingsRegistry.saveDomain('test.domain', { foo: 'bar' });
    expect(apiFetch).toHaveBeenCalledWith('/api/settings/test.domain', {
      method: 'POST',
      body: JSON.stringify({ data: { foo: 'bar' } }),
    });
  });
});
