import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Layout from '../Layout';
import { LogoutWarningModal } from '../LogoutWarningModal';
import * as outboxModule from '../../db/outbox';

// Mock ResizeObserver for framer-motion / components
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

vi.mock('../../hooks/useServerConnection', () => ({
  useServerConnection: vi.fn(() => ({ isOnline: true })),
}));

describe('Logout Guard & Modal (ARCH-1 PR1)', () => {
  const onLogoutMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls onLogout directly when unsentCount is 0', () => {
    vi.spyOn(outboxModule, 'useUnsentCount').mockReturnValue(0);

    render(
      <Layout
        onLogout={onLogoutMock}
        activeTab="dashboard"
        setActiveTab={vi.fn()}
        lang="ar"
        setLang={vi.fn()}
      >
        <div>Content</div>
      </Layout>
    );

    const logoutBtn = screen.getByTestId('logout-button');
    fireEvent.click(logoutBtn);

    // onLogout must be called directly with 0 pending items
    expect(onLogoutMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('logout-warning-modal')).toBeNull();
  });

  it('opens LogoutWarningModal and prevents direct onLogout when unsentCount > 0', () => {
    vi.spyOn(outboxModule, 'useUnsentCount').mockReturnValue(3);

    render(
      <Layout
        onLogout={onLogoutMock}
        activeTab="dashboard"
        setActiveTab={vi.fn()}
        lang="ar"
        setLang={vi.fn()}
      >
        <div>Content</div>
      </Layout>
    );

    const logoutBtn = screen.getByTestId('logout-button');
    fireEvent.click(logoutBtn);

    // onLogout must NOT be called directly
    expect(onLogoutMock).not.toHaveBeenCalled();

    // Modal must be visible
    expect(screen.getByTestId('logout-warning-modal')).toBeDefined();
    expect(screen.getByText(/يوجد 3 عملية بيع لم تُسجل على الخادم بعد/i)).toBeDefined();
  });

  it('closes modal without calling onLogout when cancel button is clicked', () => {
    const onCloseMock = vi.fn();

    render(
      <LogoutWarningModal
        isOpen={true}
        unsentCount={2}
        onClose={onCloseMock}
        onConfirm={onLogoutMock}
        lang="ar"
      />
    );

    const cancelBtn = screen.getByRole('button', { name: 'إلغاء والعودة' });
    fireEvent.click(cancelBtn);

    expect(onCloseMock).toHaveBeenCalled();
    expect(onLogoutMock).not.toHaveBeenCalled();
  });

  it('rejects wrong PIN and displays error message without logging out', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ code: 'INVALID_PIN' }),
    });

    render(
      <LogoutWarningModal
        isOpen={true}
        unsentCount={2}
        onClose={vi.fn()}
        onConfirm={onLogoutMock}
        lang="ar"
      />
    );

    const pinInput = screen.getByTestId('owner-pin-input');
    fireEvent.change(pinInput, { target: { value: '9999' } });

    const submitBtn = screen.getByTestId('confirm-logout-button');
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId('pin-error-message').textContent).toContain(
        'الرمز السري للمالك غير صحيح'
      );
    });

    expect(onLogoutMock).not.toHaveBeenCalled();
  });

  it('accepts correct PIN, authenticates with server, and calls onConfirm', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ user: { id: 1, fullName: 'Owner' } }),
    });

    render(
      <LogoutWarningModal
        isOpen={true}
        unsentCount={2}
        onClose={vi.fn()}
        onConfirm={onLogoutMock}
        lang="ar"
      />
    );

    const pinInput = screen.getByTestId('owner-pin-input');
    fireEvent.change(pinInput, { target: { value: '1234' } });

    const submitBtn = screen.getByTestId('confirm-logout-button');
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onLogoutMock).toHaveBeenCalledTimes(1);
    });
  });

  it('switches to offline fallback on network failure and allows logout via explicit typed confirmation', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

    render(
      <LogoutWarningModal
        isOpen={true}
        unsentCount={2}
        onClose={vi.fn()}
        onConfirm={onLogoutMock}
        lang="ar"
      />
    );

    const pinInput = screen.getByTestId('owner-pin-input');
    fireEvent.change(pinInput, { target: { value: '1234' } });

    const submitBtn = screen.getByTestId('confirm-logout-button');
    fireEvent.click(submitBtn);

    // Should switch to offline mode
    await waitFor(() => {
      expect(screen.getByText('الخادم غير متصل')).toBeDefined();
    });

    const confirmInput = screen.getByTestId('offline-confirmation-input');
    const forceLogoutBtn = screen.getByTestId('force-logout-button');

    // Initially disabled
    expect(forceLogoutBtn.hasAttribute('disabled')).toBe(true);

    // Type confirmation
    fireEvent.change(confirmInput, { target: { value: 'تأكيد' } });
    expect(forceLogoutBtn.hasAttribute('disabled')).toBe(false);

    fireEvent.click(forceLogoutBtn);
    expect(onLogoutMock).toHaveBeenCalledTimes(1);
  });
});
