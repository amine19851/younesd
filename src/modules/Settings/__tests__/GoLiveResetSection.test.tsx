import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import GoLiveResetSection from '../components/GoLiveResetSection';
import { SystemAPI, type GoLiveResetStatusResponse } from '../../../api/client';
import * as wipeModule from '../../../db/wipeClientState';
import toast from 'react-hot-toast';

vi.mock('../../../api/client', () => ({
  SystemAPI: {
    getGoLiveResetStatus: vi.fn(),
    lockGoLiveReset: vi.fn(),
  },
}));

vi.mock('../../../db/wipeClientState', () => ({
  wipeClientLocalState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../core/sync/syncEngine', () => ({
  syncEngine: {
    stop: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const BASE_STATUS: GoLiveResetStatusResponse = {
  success: true,
  counts: {
    salesCount: 14,
    documentsCount: 20,
    ledgerCount: 40,
    shiftsCount: 3,
    openShiftsCount: 0,
    productsCount: 150,
    customersCount: 45,
    suppliersCount: 12,
    mobileDevicesCount: 1,
    expensesCount: 4,
    supplierInvoicesCount: 2,
    purchaseOrdersCount: 1,
  },
  distinctSaleDays: 2,
  autoLockThresholdDays: 7,
  manualLocked: false,
  autoLocked: false,
  isLocked: false,
  lockReason: null,
  lockedAt: null,
  lockedBy: null,
  dbEpoch: 'epoch-test-001',
  confirmationPhrase: 'تأكيد الانطلاق',
};

describe('Wave GL-W2: GoLiveResetSection 5-Gate Wizard & Production Lock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(SystemAPI.getGoLiveResetStatus).mockResolvedValue(BASE_STATUS);
    delete (window as unknown as { electron?: unknown }).electron;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows locked banner and hides wizard trigger when auto-locked (>7 sale days) or manually locked', async () => {
    vi.mocked(SystemAPI.getGoLiveResetStatus).mockResolvedValue({
      ...BASE_STATUS,
      distinctSaleDays: 9,
      autoLocked: true,
      isLocked: true,
      lockReason: 'auto_production_days',
    });

    render(<GoLiveResetSection />);
    const banner = await screen.findByTestId('golive-reset-locked-banner');
    expect(banner.textContent).toContain('9 أيام مختلفة');
    expect(screen.queryByTestId('open-golive-reset-wizard-btn')).not.toBeInTheDocument();
  });

  it('blocks reset execution when an open shift exists', async () => {
    vi.mocked(SystemAPI.getGoLiveResetStatus).mockResolvedValue({
      ...BASE_STATUS,
      counts: { ...BASE_STATUS.counts, openShiftsCount: 1 },
    });

    render(<GoLiveResetSection />);
    await screen.findByTestId('golive-open-shift-warning');

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-golive-reset-wizard-btn'));
    });
    expect(screen.getByTestId('golive-modal-open-shift-blocker')).toBeInTheDocument();
    expect(screen.getByTestId('golive-confirm-execute-btn')).toBeDisabled();
  });

  it('enforces 5-second countdown, PIN, and literal confirmation phrase, then runs Electron IPC + wipeClientLocalState', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const goliveResetMock = vi.fn().mockResolvedValue({
      success: true,
      mode: 'operational_reset',
      dbEpoch: 'epoch-fresh-999',
      preResetBackupFile: 'pre-golive-reset-2026-12-25.db',
    });
    (window as unknown as { electron: { goliveReset: typeof goliveResetMock } }).electron = {
      goliveReset: goliveResetMock,
    };

    const reloadMock = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadMock },
    });

    render(<GoLiveResetSection />);
    await waitFor(() => {
      expect(screen.getByTestId('golive-status-summary')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('open-golive-reset-wizard-btn'));
    });

    // Toggle zeroProductStock in default Mode 1
    fireEvent.click(screen.getByTestId('opt-zero-stock'));

    // Enter PIN + confirmation phrase, button MUST still be disabled during 5s cooldown
    fireEvent.change(screen.getByTestId('golive-pin-input'), { target: { value: '654321' } });
    fireEvent.change(screen.getByTestId('golive-phrase-input'), {
      target: { value: 'تأكيد الانطلاق' },
    });
    const submitBtn = screen.getByTestId('golive-confirm-execute-btn');
    expect(submitBtn).toBeDisabled();

    // Advance 5 seconds for cooldown completion
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(submitBtn).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(submitBtn);
    });
    await waitFor(() => {
      expect(goliveResetMock).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'operational_reset',
          pin: '654321',
          confirmationPhrase: 'تأكيد الانطلاق',
          options: expect.objectContaining({
            keepProducts: true,
            zeroProductStock: true,
            keepCustomers: true,
            keepSuppliers: true,
          }),
        })
      );
    });

    expect(wipeModule.wipeClientLocalState).toHaveBeenCalledWith({
      preserveDisplayPrefs: true,
      nextDbEpoch: 'epoch-fresh-999',
    });
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining('pre-golive-reset-2026-12-25.db')
    );
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('allows admin to permanently lock Go-Live Reset after shop launch', async () => {
    vi.mocked(SystemAPI.lockGoLiveReset).mockResolvedValue({
      ...BASE_STATUS,
      manualLocked: true,
      isLocked: true,
      lockReason: 'manual',
      lockedBy: 'Admin',
      lockedAt: '2026-12-25T21:00:00.000Z',
    });

    render(<GoLiveResetSection />);
    await waitFor(() => {
      expect(screen.getByTestId('open-golive-lock-modal-btn')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('open-golive-lock-modal-btn'));
    fireEvent.change(screen.getByTestId('golive-lock-pin-input'), { target: { value: '654321' } });
    fireEvent.click(screen.getByTestId('confirm-golive-lock-btn'));

    await waitFor(() => {
      expect(SystemAPI.lockGoLiveReset).toHaveBeenCalledWith('654321');
      expect(screen.getByTestId('golive-reset-locked-banner')).toBeInTheDocument();
    });
  });
});
