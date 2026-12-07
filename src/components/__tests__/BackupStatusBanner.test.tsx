import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { BackupStatusBanner, getBackupBannerState } from '../BackupStatusBanner';
import { SystemAPI, BackupStatus } from '../../api/client';
import { useStore } from '../../store/useStore';

vi.mock('../../api/client', () => ({
  SystemAPI: {
    getBackupStatus: vi.fn(),
  },
}));

vi.mock('../../store/useStore', () => ({
  useStore: vi.fn(),
}));

const mockGetBackupStatus = vi.mocked(SystemAPI.getBackupStatus);
const mockUseStore = vi.mocked(useStore);

describe('getBackupBannerState', () => {
  const base: BackupStatus = {
    lastBackupAt: '2026-10-01T00:00:00Z',
    lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
    lastOffsiteError: null,
    lastOffsiteErrorAt: null,
    offsiteConfigured: true,
    localAgeHours: 1,
    offsiteAgeHours: 1,
    localStale: false,
    offsiteStale: false,
    offsiteMissing: false,
  };

  it('null -> none', () => {
    expect(getBackupBannerState(null)).toEqual({ level: 'none', code: null });
  });

  it('all-ok -> none', () => {
    expect(getBackupBannerState(base)).toEqual({ level: 'none', code: null });
  });

  it('localStale with 30h -> red/hours 30', () => {
    expect(getBackupBannerState({ ...base, localStale: true, localAgeHours: 30.5 })).toEqual({
      level: 'red',
      code: 'LOCAL_STALE',
      hours: 30,
    });
  });

  it('localStale with lastBackupAt null -> red without hours', () => {
    expect(
      getBackupBannerState({ ...base, localStale: true, lastBackupAt: null, localAgeHours: null })
    ).toEqual({
      level: 'red',
      code: 'LOCAL_STALE',
      hours: undefined,
    });
  });

  it('error newer than last copy -> amber OFFSITE_ERROR with reason', () => {
    expect(
      getBackupBannerState({
        ...base,
        lastOffsiteError: 'OFFSITE_DIR_NOT_FOUND',
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
        lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
      })
    ).toEqual({ level: 'amber', code: 'OFFSITE_ERROR', reason: 'NOT_FOUND' });

    expect(
      getBackupBannerState({
        ...base,
        lastOffsiteError: 'OFFSITE_DIR_INVALID /bad',
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
        lastOffsiteCopyAt: null,
      })
    ).toEqual({ level: 'amber', code: 'OFFSITE_ERROR', reason: 'INVALID' });

    expect(
      getBackupBannerState({
        ...base,
        lastOffsiteError: 'OFFSITE_CORRUPTED: SHA256 mismatch',
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
        lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
      })
    ).toEqual({ level: 'amber', code: 'OFFSITE_ERROR', reason: 'CORRUPTED' });

    expect(
      getBackupBannerState({
        ...base,
        lastOffsiteError: 'UNKNOWN_ERROR',
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
        lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
      })
    ).toEqual({ level: 'amber', code: 'OFFSITE_ERROR', reason: 'OTHER' });
  });

  it('error OLDER than last copy -> falls through', () => {
    expect(
      getBackupBannerState({
        ...base,
        lastOffsiteError: 'UNKNOWN',
        lastOffsiteErrorAt: '2026-10-01T00:00:00Z',
        lastOffsiteCopyAt: '2026-10-02T00:00:00Z',
      })
    ).toEqual({ level: 'none', code: null });
  });

  it('offsiteStale 8 days -> amber days 8', () => {
    expect(
      getBackupBannerState({ ...base, offsiteStale: true, offsiteAgeHours: 8 * 24.5 })
    ).toEqual({
      level: 'amber',
      code: 'OFFSITE_STALE',
      days: 8,
    });
  });

  it('offsiteStale never copied -> amber without days', () => {
    expect(
      getBackupBannerState({
        ...base,
        offsiteStale: true,
        offsiteAgeHours: null,
        lastOffsiteCopyAt: null,
      })
    ).toEqual({ level: 'amber', code: 'OFFSITE_STALE', days: undefined });
  });

  it('offsiteMissing -> info', () => {
    expect(getBackupBannerState({ ...base, offsiteMissing: true })).toEqual({
      level: 'info',
      code: 'OFFSITE_MISSING',
    });
  });

  it('priority: localStale + offsiteError -> red wins', () => {
    expect(
      getBackupBannerState({
        ...base,
        localStale: true,
        lastOffsiteError: 'ERROR',
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
      })
    ).toEqual({ level: 'red', code: 'LOCAL_STALE', hours: 1 });
  });

  it('offsiteConfigured=false + stale flags ignored', () => {
    expect(
      getBackupBannerState({
        ...base,
        offsiteConfigured: false,
        offsiteStale: true,
        lastOffsiteError: 'ERROR',
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
        lastOffsiteCopyAt: null,
      })
    ).toEqual({ level: 'none', code: null });
  });
});

describe('BackupStatusBanner Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockUseStore.mockImplementation((selector: any) =>
      selector({ currentUser: { role: { name: 'admin' } } })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('red banner has role alert and no dismiss button', async () => {
    mockGetBackupStatus.mockResolvedValue({
      lastBackupAt: '2026-10-01T00:00:00Z',
      lastOffsiteCopyAt: null,
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
      offsiteConfigured: false,
      localAgeHours: 30,
      offsiteAgeHours: null,
      localStale: true,
      offsiteStale: false,
      offsiteMissing: false,
    });

    render(<BackupStatusBanner lang="ar" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull(); // No dismiss button
    expect(alert.textContent).toContain('30');
  });

  it('info banner dismiss hides it and persists in sessionStorage', async () => {
    mockGetBackupStatus.mockResolvedValue({
      lastBackupAt: '2026-10-01T00:00:00Z',
      lastOffsiteCopyAt: null,
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
      offsiteConfigured: false,
      localAgeHours: 1,
      offsiteAgeHours: null,
      localStale: false,
      offsiteStale: false,
      offsiteMissing: true,
    });

    const { unmount } = render(<BackupStatusBanner lang="ar" />);

    await screen.findByRole('status');
    const dismissBtn = await screen.findByRole('button');

    fireEvent.click(dismissBtn);

    expect(screen.queryByRole('status')).toBeNull();
    expect(sessionStorage.getItem('backupBannerInfoDismissed')).toBe('true');

    unmount();

    // Rerender to ensure it stays hidden
    render(<BackupStatusBanner lang="ar" />);
    // Since it's async we wait a bit, but it shouldn't render
    await new Promise(r => setTimeout(r, 50));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('no banner when API rejects with AppError status 403', async () => {
    mockGetBackupStatus.mockRejectedValue(Object.assign(new Error('HTTP 403'), { status: 403 }));

    render(<BackupStatusBanner lang="ar" />);
    await new Promise(r => setTimeout(r, 50));
    expect(mockGetBackupStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('for role cashier the API is called ZERO times', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockUseStore.mockImplementation((selector: any) =>
      selector({ currentUser: { role: { name: 'cashier' } } })
    );

    render(<BackupStatusBanner lang="ar" />);
    expect(mockGetBackupStatus).not.toHaveBeenCalled();
  });

  it('clears the banner when role changes from admin to cashier', async () => {
    mockGetBackupStatus.mockResolvedValue({
      lastBackupAt: '2026-10-01T00:00:00Z',
      lastOffsiteCopyAt: null,
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
      offsiteConfigured: false,
      localAgeHours: 30, // triggers red banner
      offsiteAgeHours: null,
      localStale: true,
      offsiteStale: false,
      offsiteMissing: false,
    });

    const { rerender } = render(<BackupStatusBanner lang="ar" />);
    await screen.findByRole('alert'); // wait for banner

    // switch to cashier
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockUseStore.mockImplementation((selector: any) =>
      selector({ currentUser: { role: { name: 'cashier' } } })
    );
    rerender(<BackupStatusBanner lang="ar" />);

    // banner should disappear
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['admin', 'manager'])(
    'for role %s it is called once on mount and again after 10 minutes; unmount clears interval',
    async roleName => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mockUseStore.mockImplementation((selector: any) =>
        selector({ currentUser: { role: { name: roleName } } })
      );
      vi.useFakeTimers();
      mockGetBackupStatus.mockResolvedValue({
        lastBackupAt: null,
        lastOffsiteCopyAt: null,
        lastOffsiteError: null,
        lastOffsiteErrorAt: null,
        offsiteConfigured: false,
        localAgeHours: null,
        offsiteAgeHours: null,
        localStale: false,
        offsiteStale: false,
        offsiteMissing: false,
      });

      const { unmount } = render(<BackupStatusBanner lang="ar" />);

      expect(mockGetBackupStatus).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(mockGetBackupStatus).toHaveBeenCalledTimes(2);

      unmount();

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(mockGetBackupStatus).toHaveBeenCalledTimes(2); // no more calls
    }
  );

  it('a failed poll after a successful one keeps the previous banner', async () => {
    vi.useFakeTimers();
    mockGetBackupStatus.mockResolvedValueOnce({
      lastBackupAt: '2026-10-01T00:00:00Z',
      lastOffsiteCopyAt: null,
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
      offsiteConfigured: false,
      localAgeHours: 30, // trigger red banner
      offsiteAgeHours: null,
      localStale: true,
      offsiteStale: false,
      offsiteMissing: false,
    });
    mockGetBackupStatus.mockRejectedValueOnce(new Error('Network error'));

    await act(async () => {
      render(<BackupStatusBanner lang="ar" />);
    });

    // First call succeeded
    expect(mockGetBackupStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeNull();

    // Advance 10 mins, second call fails
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    });
    expect(mockGetBackupStatus).toHaveBeenCalledTimes(2);

    // Banner should still be there (it ignores the network error)
    expect(screen.queryByRole('alert')).not.toBeNull();
  });

  it('ar and fr both render text', async () => {
    mockGetBackupStatus.mockResolvedValue({
      lastBackupAt: null,
      lastOffsiteCopyAt: null,
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
      offsiteConfigured: true,
      localAgeHours: null,
      offsiteAgeHours: 8 * 24,
      localStale: false,
      offsiteStale: true,
      offsiteMissing: false,
    });

    let unmountFn: () => void;
    await act(async () => {
      const res = render(<BackupStatusBanner lang="ar" />);
      unmountFn = res.unmount;
    });

    const alertAr = screen.getByRole('status');
    expect(alertAr.textContent).toContain('8');

    unmountFn!();
    mockGetBackupStatus.mockClear();

    await act(async () => {
      render(<BackupStatusBanner lang="fr" />);
    });
    const alertFr = screen.getByRole('status');
    expect(alertFr.textContent).toContain('8');
  });

  it('renders specific Arabic text for each OFFSITE_ERROR reason and never exposes raw error strings', async () => {
    const renderReason = async (errorString: string) => {
      mockGetBackupStatus.mockResolvedValueOnce({
        lastBackupAt: '2026-10-01T00:00:00Z',
        lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
        lastOffsiteError: errorString,
        lastOffsiteErrorAt: '2026-10-02T00:00:00Z',
        offsiteConfigured: true,
        localAgeHours: 1,
        offsiteAgeHours: 1,
        localStale: false,
        offsiteStale: false,
        offsiteMissing: false,
      });
      let unmountFn: () => void;
      await act(async () => {
        const res = render(<BackupStatusBanner lang="ar" />);
        unmountFn = res.unmount;
      });
      const alert = screen.getByRole('status');
      const text = alert.textContent || '';
      unmountFn!();
      mockGetBackupStatus.mockClear();
      return text;
    };

    const textNotFound = await renderReason('OFFSITE_DIR_NOT_FOUND: E:\\');
    const textInvalid = await renderReason('OFFSITE_DIR_INVALID: C:\\Windows');
    const textCorrupted = await renderReason('OFFSITE_CORRUPTED: SHA256 mismatch in E:\\db');
    const textOther = await renderReason('UNKNOWN_SERVER_ERROR details here');

    expect(textNotFound).not.toBe(textInvalid);
    expect(textInvalid).not.toBe(textCorrupted);
    expect(textCorrupted).not.toBe(textOther);

    const allTexts = [textNotFound, textInvalid, textCorrupted, textOther].join(' ');
    expect(allTexts).not.toContain('OFFSITE_DIR_NOT_FOUND');
    expect(allTexts).not.toContain('E:\\');
    expect(allTexts).not.toContain('C:\\Windows');
    expect(allTexts).not.toContain('SHA256');
    expect(allTexts).not.toContain('UNKNOWN_SERVER_ERROR');
  });

  it('surfaces unresolved cloud S3 errors cleanly in amber banner without leaking raw error text', async () => {
    expect(
      getBackupBannerState({
        ...{
          lastBackupAt: '2026-10-01T00:00:00Z',
          lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
          lastOffsiteError: null,
          lastOffsiteErrorAt: null,
          offsiteConfigured: true,
          cloudConfigured: true,
          lastCloudSyncAt: '2026-10-01T00:00:00Z',
          lastCloudError: 'CLOUD_S3_UPLOAD_TIMEOUT: secret-bucket.r2.dev',
          lastCloudErrorAt: '2026-10-02T00:00:00Z',
          localAgeHours: 1,
          offsiteAgeHours: 1,
          localStale: false,
          offsiteStale: false,
          offsiteMissing: false,
        },
      })
    ).toEqual({ level: 'amber', code: 'CLOUD_ERROR' });

    expect(
      getBackupBannerState({
        lastBackupAt: '2026-10-01T00:00:00Z',
        lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
        lastOffsiteError: null,
        lastOffsiteErrorAt: null,
        offsiteConfigured: true,
        cloudConfigured: true,
        lastCloudSyncAt: '2026-10-03T00:00:00Z',
        lastCloudError: 'OLD_CLOUD_ERROR',
        lastCloudErrorAt: '2026-10-02T00:00:00Z',
        localAgeHours: 1,
        offsiteAgeHours: 1,
        localStale: false,
        offsiteStale: false,
        offsiteMissing: false,
      })
    ).toEqual({ level: 'none', code: null });

    mockGetBackupStatus.mockResolvedValueOnce({
      lastBackupAt: '2026-10-01T00:00:00Z',
      lastOffsiteCopyAt: '2026-10-01T00:00:00Z',
      lastOffsiteError: null,
      lastOffsiteErrorAt: null,
      offsiteConfigured: true,
      cloudConfigured: true,
      lastCloudSyncAt: null,
      lastCloudError: 'CLOUD_S3_UPLOAD_TIMEOUT: https://private.r2.dev',
      lastCloudErrorAt: '2026-10-02T00:00:00Z',
      localAgeHours: 1,
      offsiteAgeHours: 1,
      localStale: false,
      offsiteStale: false,
      offsiteMissing: false,
    });

    await act(async () => {
      render(<BackupStatusBanner lang="ar" />);
    });

    const banner = screen.getByRole('status');
    expect(banner.textContent).toContain('فشل الرفع السحابي للنسخة الاحتياطية');
    expect(banner.textContent).not.toContain('CLOUD_S3_UPLOAD_TIMEOUT');
    expect(banner.textContent).not.toContain('private.r2.dev');
  });
});
