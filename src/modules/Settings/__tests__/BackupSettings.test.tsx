import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BackupSettings from '../pages/BackupSettings';
import { SystemAPI } from '../../../api/client';
import toast from 'react-hot-toast';

const { mockUseUnsentCount } = vi.hoisted(() => ({
  mockUseUnsentCount: vi.fn(() => 0),
}));

vi.mock('../../../db/outbox', () => ({
  useUnsentCount: mockUseUnsentCount,
}));

vi.mock('../../../api/client', () => ({
  SystemAPI: {
    createBackup: vi.fn(),
    getBackupStatus: vi.fn(),
    getPreUpdateCheck: vi.fn(),
    exportLogs: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('BackupSettings — Honest Manual Backup (Q-97 / BACKUP-UI-1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseUnsentCount.mockReturnValue(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Badge test: does NOT claim cloud sync is enabled statically', () => {
    render(<BackupSettings />);
    const badge = screen.getByTestId('cloud-sync-badge');
    expect(badge).toBeInTheDocument();
    expect(badge.textContent).not.toContain('المزامنة مفعلة');
    expect(badge.textContent).toContain('المزامنة السحابية غير مفعّلة');
  });

  it('Success path: calls server API and shows success details ONLY after server confirms creation', async () => {
    let resolvePromise: (value: {
      success: boolean;
      message: string;
      file: string;
    }) => void = () => {};
    const backupPromise = new Promise<{ success: boolean; message: string; file: string }>(
      resolve => {
        resolvePromise = resolve;
      }
    );

    vi.mocked(SystemAPI.createBackup).mockReturnValue(backupPromise);

    render(<BackupSettings />);

    const backupButton = screen.getByRole('button', { name: /أخذ نسخة احتياطية الآن/i });
    expect(backupButton).not.toBeDisabled();

    // Click backup button
    fireEvent.click(backupButton);

    // Button must be disabled while running
    expect(backupButton).toBeDisabled();
    expect(backupButton.textContent).toContain('جاري إنشاء النسخة في الخادم...');

    // Before server resolves: NO success toast, NO success details box
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByTestId('backup-success-info')).not.toBeInTheDocument();

    // Now resolve server response
    resolvePromise({
      success: true,
      message: 'Backup created successfully in server/backups',
      file: 'D:\\SuperPOS_home\\server\\backups\\superpos-2026-10-26-180000.db',
    });

    // Wait for success toast and UI update
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('تم أخذ نسخة احتياطية حقيقية بنجاح على الخادم!');
    });

    // Button is re-enabled
    expect(backupButton).not.toBeDisabled();

    // Success details box is visible with file details
    const successBox = screen.getByTestId('backup-success-info');
    expect(successBox).toBeInTheDocument();
    expect(successBox.textContent).toContain('superpos-2026-10-26-180000.db');
    expect(successBox.textContent).toContain(
      'D:\\SuperPOS_home\\server\\backups\\superpos-2026-10-26-180000.db'
    );
    expect(successBox.textContent).toContain('تم التحقق بنجاح عبر SQLite VACUUM INTO');

    // Copy path button test
    const copyBtn = screen.getByTestId('copy-backup-path-btn');
    expect(copyBtn).toBeInTheDocument();
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: {
        writeText: writeTextSpy,
      },
    });
    fireEvent.click(copyBtn);
    expect(writeTextSpy).toHaveBeenCalledWith(
      'D:\\SuperPOS_home\\server\\backups\\superpos-2026-10-26-180000.db'
    );
  });

  it('Failure path (server error): shows clear Arabic error and NO success message', async () => {
    vi.mocked(SystemAPI.createBackup).mockRejectedValue(new Error('Internal database lock error'));

    render(<BackupSettings />);

    const backupButton = screen.getByRole('button', { name: /أخذ نسخة احتياطية الآن/i });
    fireEvent.click(backupButton);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('Internal database lock error')
      );
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByTestId('backup-success-info')).not.toBeInTheDocument();

    const errorBox = screen.getByTestId('backup-error-info');
    expect(errorBox).toBeInTheDocument();
    expect(errorBox.textContent).toContain('فشل أخذ النسخة الاحتياطية');
    expect(errorBox.textContent).toContain('Internal database lock error');
    expect(backupButton).not.toBeDisabled();
  });

  it('Failure path (offline / network error): shows network error and NO success message', async () => {
    vi.mocked(SystemAPI.createBackup).mockRejectedValue(new Error('Network error'));

    render(<BackupSettings />);

    const backupButton = screen.getByRole('button', { name: /أخذ نسخة احتياطية الآن/i });
    fireEvent.click(backupButton);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Network error'));
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByTestId('backup-success-info')).not.toBeInTheDocument();

    const errorBox = screen.getByTestId('backup-error-info');
    expect(errorBox).toBeInTheDocument();
    expect(errorBox.textContent).toContain('Network error');
  });

  it('Failure path (timeout error): shows timeout error and NO success message', async () => {
    vi.mocked(SystemAPI.createBackup).mockRejectedValue(new Error('Request timed out'));

    render(<BackupSettings />);

    const backupButton = screen.getByRole('button', { name: /أخذ نسخة احتياطية الآن/i });
    fireEvent.click(backupButton);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Request timed out'));
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.queryByTestId('backup-success-info')).not.toBeInTheDocument();

    const errorBox = screen.getByTestId('backup-error-info');
    expect(errorBox).toBeInTheDocument();
    expect(errorBox.textContent).toContain('Request timed out');
  });

  it('Double-click prevention: does not issue second request while first is in flight', async () => {
    let resolveBackup: () => void = () => {};
    const pendingPromise = new Promise<{ success: boolean; message: string; file: string }>(
      resolve => {
        resolveBackup = () =>
          resolve({
            success: true,
            message: 'ok',
            file: 'server/backups/superpos-test.db',
          });
      }
    );

    vi.mocked(SystemAPI.createBackup).mockReturnValue(pendingPromise);

    render(<BackupSettings />);

    const backupButton = screen.getByRole('button', { name: /أخذ نسخة احتياطية الآن/i });
    fireEvent.click(backupButton);
    fireEvent.click(backupButton);
    fireEvent.click(backupButton);

    expect(SystemAPI.createBackup).toHaveBeenCalledTimes(1);

    resolveBackup();
    await waitFor(() => {
      expect(backupButton).not.toBeDisabled();
    });
  });

  it('Cloud sync toggle is disabled with honest badge and explanation', () => {
    render(<BackupSettings />);
    expect(screen.getByText('المزامنة السحابية غير مفعلة في هذا الإصدار')).toBeInTheDocument();
    const checkboxes = screen.getAllByRole('checkbox');
    const cloudCheckbox = checkboxes[1];
    expect(cloudCheckbox).toBeDisabled();
  });

  it('Pre-Update Readiness Check: fetches and displays readiness checklist and version', async () => {
    vi.mocked(SystemAPI.getPreUpdateCheck).mockResolvedValue({
      success: true,
      appVersion: '1.1.1',
      schemaVersion: 37,
      appliedMigrationsCount: 37,
      checks: {
        openShiftsCount: 0,
        openShifts: [],
        integrityOk: true,
        journalMode: 'wal',
        hasRecentBackup: true,
        lastBackupFile: 'superpos-2026-11-20.db',
        lastBackupAt: '2026-11-20T12:00:00.000Z',
        localAgeHours: 0.2,
      },
      serverReadyForUpdate: true,
    });

    render(<BackupSettings />);

    expect(screen.getByTestId('pre-update-readiness-card')).toBeInTheDocument();
    expect(screen.getByTestId('system-version-badge')).toHaveTextContent('v1.1.1');

    const checkBtn = screen.getByTestId('run-pre-update-check-btn');
    fireEvent.click(checkBtn);

    await waitFor(() => {
      expect(screen.getByTestId('pre-update-results')).toBeInTheDocument();
    });

    expect(screen.getByTestId('pre-update-verdict')).toHaveTextContent(
      'النظام جاهز تماماً للتحديث الآمن'
    );
  });

  it('Restore Database: shows info toast when electron is not present (browser mode)', () => {
    delete (window as unknown as { electron?: unknown }).electron;
    render(<BackupSettings />);

    const restoreBtn = screen.getByTestId('restore-backup-btn');
    fireEvent.click(restoreBtn);

    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('تطبيق سطح المكتب'));
  });

  it('Restore Database: invokes selectBackupFile and restoreBackup in Electron environment', async () => {
    const selectMock = vi.fn().mockResolvedValue('C:\\backups\\superpos-2026.db');
    const restoreMock = vi.fn().mockResolvedValue({ success: true });

    (
      window as unknown as {
        electron: { selectBackupFile: typeof selectMock; restoreBackup: typeof restoreMock };
      }
    ).electron = {
      selectBackupFile: selectMock,
      restoreBackup: restoreMock,
    };

    render(<BackupSettings />);

    const restoreBtn = screen.getByTestId('restore-backup-btn');
    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(selectMock).toHaveBeenCalled();
      expect(screen.getByTestId('confirm-restore-backup-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('confirm-restore-backup-btn'));

    await waitFor(() => {
      expect(restoreMock).toHaveBeenCalledWith('C:\\backups\\superpos-2026.db');
      expect(toast.success).toHaveBeenCalledWith('تمت استعادة قاعدة البيانات بنجاح!');
    });
  });

  it('Prompts for passphrase when selecting an encrypted .spbak backup and forwards passphrase to restoreBackup', async () => {
    const selectMock = vi.fn().mockResolvedValue('D:\\External\\superpos-2026.db.spbak');
    const restoreMock = vi.fn().mockResolvedValue({ success: true });

    (
      window as unknown as {
        electron: { selectBackupFile: typeof selectMock; restoreBackup: typeof restoreMock };
      }
    ).electron = {
      selectBackupFile: selectMock,
      restoreBackup: restoreMock,
    };

    render(<BackupSettings />);
    fireEvent.click(screen.getByTestId('restore-backup-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('restore-passphrase-input')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId('restore-passphrase-input'), {
      target: { value: 'SecretPass123' },
    });
    fireEvent.click(screen.getByTestId('confirm-restore-backup-btn'));

    await waitFor(() => {
      expect(restoreMock).toHaveBeenCalledWith('D:\\External\\superpos-2026.db.spbak', {
        passphrase: 'SecretPass123',
      });
      expect(toast.success).toHaveBeenCalledWith('تمت استعادة قاعدة البيانات بنجاح!');
    });
  });

  it('Enforces 8-char minimum encryption passphrase and guards restore when Outbox has unsent items', async () => {
    mockUseUnsentCount.mockReturnValue(2);

    const selectMock = vi.fn().mockResolvedValue('C:\\backups\\superpos-2026.db');
    const restoreMock = vi.fn().mockResolvedValue({ success: true });
    (
      window as unknown as {
        electron: { selectBackupFile: typeof selectMock; restoreBackup: typeof restoreMock };
      }
    ).electron = {
      selectBackupFile: selectMock,
      restoreBackup: restoreMock,
    };

    render(<BackupSettings />);

    // 1. Validate 8-char minimum password on offsite encryption form
    fireEvent.click(screen.getByTestId('offsite-encryption-switch'));
    fireEvent.change(screen.getByTestId('offsite-encryption-password'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByTestId('save-offsite-settings-btn'));
    expect(toast.error).toHaveBeenCalledWith(
      'كلمة مرور تشفير النسخ الاحتياطي يجب أن لا تقل عن 8 أحرف'
    );

    // 2. Restore modal warns and keeps Confirm button disabled until acknowledged when unsentCount > 0
    fireEvent.click(screen.getByTestId('restore-backup-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-unsent-outbox-warning')).toBeInTheDocument();
    });
    const confirmBtn = screen.getByTestId('confirm-restore-backup-btn');
    expect(confirmBtn).toBeDisabled();

    fireEvent.click(screen.getByTestId('restore-acknowledge-unsent-checkbox'));
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(restoreMock).toHaveBeenCalledWith('C:\\backups\\superpos-2026.db');
    });
  });

  it('M-P5: exports Desktop Blackbox JSON bundle and exposes open-logs-folder button in Electron', async () => {
    const openLogsFolderMock = vi.fn().mockResolvedValue({ success: true, path: 'C:\\logs' });
    (
      window as unknown as {
        electron?: { openLogsFolder?: typeof openLogsFolderMock };
      }
    ).electron = { openLogsFolder: openLogsFolderMock };
    vi.mocked(SystemAPI.exportLogs).mockResolvedValue({
      success: true,
      exportedAt: '2026-12-23T12:00:00.000Z',
      system: {
        appVersion: '1.1.1',
        nodeVersion: 'v22.0.0',
        platform: 'win32',
        arch: 'x64',
        uptimeSeconds: 120,
        memoryRssMb: 80,
        dbSizeBytes: 1024,
        journalMode: 'wal',
        schemaVersion: 60,
        appliedMigrationsCount: 61,
      },
      auditSummary: { totalEntries: 5, lastAuditAt: null },
      recentServerErrorsCount: 0,
      recentServerErrors: [],
    });

    if (!window.URL.createObjectURL) {
      window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-blackbox');
    } else {
      vi.spyOn(window.URL, 'createObjectURL').mockReturnValue('blob:mock-blackbox');
    }
    if (!window.URL.revokeObjectURL) {
      window.URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(window.URL, 'revokeObjectURL').mockImplementation(() => {});
    }

    render(<BackupSettings />);

    expect(screen.getByTestId('diagnostics-blackbox-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('open-logs-folder-btn'));
    await waitFor(() => {
      expect(openLogsFolderMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByTestId('export-diagnostics-bundle-btn'));
    await waitFor(() => {
      expect(SystemAPI.exportLogs).toHaveBeenCalledWith(200);
      expect(toast.success).toHaveBeenCalledWith('تم تصدير حزمة التشخيص الكاملة (Blackbox) بنجاح');
    });
  });
});
