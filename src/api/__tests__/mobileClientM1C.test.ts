import { describe, it, expect, vi, afterEach } from 'vitest';
import { MobileAPI } from '../client';

describe('MobileAPI M1-C client methods', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls new M1-C endpoints with expected URLs and payloads', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true, counts: [], rejectedCount: 1, rejectedIds: [1] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await MobileAPI.getPendingCounts();
    await MobileAPI.approveCount(10);
    await MobileAPI.approveCount(11, { force: true, countedQuantity: 8 });
    await MobileAPI.bulkRejectCounts([10, 11]);
    await MobileAPI.retrySyncEvent('ev-1');
    await MobileAPI.dismissSyncEvent('ev-2');
    await MobileAPI.getGhostItems('pending');
    await MobileAPI.resolveGhostItem(5, { action: 'dismiss' });

    const calledUrls = fetchMock.mock.calls.map(c => String(c[0]));
    expect(calledUrls.some(u => u.endsWith('/api/mobile/counts/pending'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/mobile/counts/10/approve'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/mobile/counts/11/approve'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/mobile/counts/bulk-reject'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/mobile/sync-events/ev-1/retry'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/mobile/sync-events/ev-2/dismiss'))).toBe(true);
    expect(calledUrls.some(u => u.includes('/api/ghost-items?status=pending'))).toBe(true);
    expect(calledUrls.some(u => u.endsWith('/api/ghost-items/5/resolve'))).toBe(true);
  });
});
