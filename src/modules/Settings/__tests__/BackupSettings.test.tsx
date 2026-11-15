import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import BackupSettings from '../pages/BackupSettings';
import { SystemAPI } from '../../../api/client';
import toast from 'react-hot-toast';

vi.mock('../../../api/client', () => ({
  SystemAPI: {
    createBackup: vi.fn(),
    getBackupStatus: vi.fn(),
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
});
