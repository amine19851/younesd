import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
    mockGetBackupStatus.mockRejectedValue(new Error('AppError status 403'));

    render(<BackupStatusBanner lang="ar" />);
    await new Promise(r => setTimeout(r, 50));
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

  it('for admin and manager it is called once on mount and again after 10 minutes; unmount clears interval', async () => {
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

    const { unmount } = render(<BackupStatusBanner lang="ar" />);
    const alertAr = await screen.findByRole('status');
    expect(alertAr.textContent).toContain('8');

    unmount();
    mockGetBackupStatus.mockClear();

    render(<BackupStatusBanner lang="fr" />);
    const alertFr = await screen.findByRole('status');
    expect(alertFr.textContent).toContain('8');
  });
});
