import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import PinLogin from '../PinLogin';
import { useStore, type AppState } from '../../store/useStore';

vi.mock('../../store/useStore', () => ({
  useStore: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...props }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className} {...props}>
        {children}
      </div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockUsers = [
  { id: 1, fullName: 'Admin' },
  { id: 2, fullName: 'Cashier' },
];

describe('PinLogin Component (Q-75)', () => {
  const mockLoginWithPin = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockLoginWithPin.mockReset();

    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        loginWithPin: mockLoginWithPin,
      } as unknown as AppState)
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/auth/users/for-login') {
          return Promise.resolve({
            ok: true,
            json: async () => mockUsers,
          } as unknown as Response);
        }
        return Promise.reject(new Error(`Unhandled URL: ${url}`));
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a) select user "Admin", press keys 1,5,9,3 on the physical keyboard -> loginWithPin called exactly once with (1, "1593")', async () => {
    mockLoginWithPin.mockResolvedValue({ ok: true });
    render(<PinLogin onLogin={vi.fn()} />);

    const adminBtn = await screen.findByText('Admin');
    fireEvent.click(adminBtn);

    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: '3' });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });

    expect(mockLoginWithPin).toHaveBeenCalledTimes(1);
    expect(mockLoginWithPin).toHaveBeenCalledWith(1, '1593');
  });

  it('b) Backspace removes the last digit, Escape returns to user selection', async () => {
    mockLoginWithPin.mockResolvedValue({ ok: true });
    render(<PinLogin onLogin={vi.fn()} />);

    const adminBtn = await screen.findByText('Admin');
    fireEvent.click(adminBtn);

    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: 'Backspace' });
    fireEvent.keyDown(window, { key: '9' });
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: '7' });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });

    expect(mockLoginWithPin).toHaveBeenCalledTimes(1);
    expect(mockLoginWithPin).toHaveBeenCalledWith(1, '1937');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText('يرجى اختيار المستخدم أولاً')).toBeInTheDocument();
  });

  it('c) users fetch rejects -> "تعذّر جلب قائمة المستخدمين" is visible WITHOUT selecting a user, plus "إعادة المحاولة" button', async () => {
    let failFirst = true;
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/users/for-login') {
        if (failFirst) {
          failFirst = false;
          return Promise.reject(new Error('Network error'));
        }
        return Promise.resolve({
          ok: true,
          json: async () => mockUsers,
        } as unknown as Response);
      }
      return Promise.reject(new Error('Unknown'));
    });

    render(<PinLogin onLogin={vi.fn()} />);

    expect(await screen.findByText('تعذّر جلب قائمة المستخدمين')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: 'إعادة المحاولة' });
    expect(retryBtn).toBeInTheDocument();

    fireEvent.click(retryBtn);
    expect(await screen.findByText('Admin')).toBeInTheDocument();
  });

  it('d) users fetch returns [] -> "لا يوجد مستخدمون نشطون" is visible', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => [],
    } as unknown as Response);

    render(<PinLogin onLogin={vi.fn()} />);

    expect(await screen.findByText('لا يوجد مستخدمون نشطون')).toBeInTheDocument();
  });

  it('e) loginWithPin resolves TOO_MANY_ATTEMPTS: countdown updates, keypad and keyboard disabled during lockout, restores after timeout', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });

    mockLoginWithPin.mockResolvedValueOnce({
      ok: false,
      code: 'TOO_MANY_ATTEMPTS',
      retryAfterMs: 3000,
    });

    render(<PinLogin onLogin={vi.fn()} />);

    // flush microtasks so fetch completes
    await act(async () => {
      await Promise.resolve();
    });

    const adminBtn = screen.getByText('Admin');
    fireEvent.click(adminBtn);

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'دخول' }));
    });

    expect(screen.getByText('محاولات كثيرة. حاول بعد 3 ثانية')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();

    // Keyboard should be ignored while locked
    fireEvent.keyDown(window, { key: '5' });

    // Advance 1s -> should show 2 seconds
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('محاولات كثيرة. حاول بعد 2 ثانية')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();

    // Advance remaining 2s -> unlock
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByText(/محاولات كثيرة/)).toBeNull();
    expect(screen.getByRole('button', { name: '1' })).not.toBeDisabled();

    // Keyboard works again
    mockLoginWithPin.mockResolvedValueOnce({ ok: true });
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: '4' });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });

    expect(mockLoginWithPin).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('f) after selecting a user the text "نسيت الرمز؟ تواصل مع المدير لإعادة ضبطه" is visible', async () => {
    render(<PinLogin onLogin={vi.fn()} />);
    const adminBtn = await screen.findByText('Admin');
    fireEvent.click(adminBtn);

    expect(screen.getByText('نسيت الرمز؟ تواصل مع المدير لإعادة ضبطه')).toBeInTheDocument();
  });

  it('g) key presses are ignored when no user is selected, and with ctrl/alt/meta modifiers; listener removed on unmount', async () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<PinLogin onLogin={vi.fn()} />);
    await screen.findByText('Admin');

    // No user selected -> ignored
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '2' });
    expect(mockLoginWithPin).not.toHaveBeenCalled();

    // Select user
    fireEvent.click(screen.getByText('Admin'));

    // Modifiers -> ignored
    fireEvent.keyDown(window, { key: '1', ctrlKey: true });
    fireEvent.keyDown(window, { key: '1', altKey: true });
    fireEvent.keyDown(window, { key: '1', metaKey: true });
    expect(mockLoginWithPin).not.toHaveBeenCalled();

    // Unmount -> cleanup
    unmount();
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    removeSpy.mockRestore();
  });

  it('h) existing behavior kept: wrong PIN (code INVALID_PIN) shows "الرمز السري غير صحيح" and clears the dots', async () => {
    mockLoginWithPin.mockResolvedValueOnce({ ok: false, code: 'INVALID_PIN' });
    render(<PinLogin onLogin={vi.fn()} />);

    const adminBtn = await screen.findByText('Admin');
    fireEvent.click(adminBtn);

    fireEvent.click(screen.getByRole('button', { name: '1' }));
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'دخول' }));
    });

    expect(screen.getByText('الرمز السري غير صحيح')).toBeInTheDocument();
  });

  it('i) resolves owner and shows "المالك (المدير)" badge, selects user and activates PIN pad', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/users/for-login') {
        return Promise.resolve({
          ok: true,
          json: async () => [{ id: 1, fullName: 'Younes Owner' }],
        } as unknown as Response);
      }
      if (url === '/api/auth/owner') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true, owner: { id: 1, fullName: 'Younes Owner' } }),
        } as unknown as Response);
      }
      return Promise.reject(new Error('Unknown'));
    });

    render(<PinLogin onLogin={vi.fn()} />);

    expect(await screen.findByText('Younes Owner')).toBeInTheDocument();
    expect(screen.getByText('اختر المستخدم')).toBeInTheDocument();
    expect(screen.getByText('المالك (المدير)')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Younes Owner'));
    expect(screen.getByText('أهلاً، Younes Owner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
  });

  it('j) owner recovery modal opens, validates inputs and submits recovery code', async () => {
    const mockRecoverOwner = vi.fn().mockResolvedValue({ ok: true });
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        loginWithPin: mockLoginWithPin,
        recoverOwner: mockRecoverOwner,
      } as unknown as AppState)
    );

    const onLogin = vi.fn();
    render(<PinLogin onLogin={onLogin} />);

    const adminBtn = await screen.findByText('Admin');
    fireEvent.click(adminBtn);

    const recoveryBtn = screen.getByText('استعادة رمز المالك (Single-use Code)');
    fireEvent.click(recoveryBtn);

    expect(screen.getByText('استعادة رمز المالك')).toBeInTheDocument();

    const codeInput = screen.getByPlaceholderText('REC-XXXX-XXXX-XXXX-XXXX');
    const [pinInput, confirmPinInput] = screen.getAllByPlaceholderText('••••••');
    expect(pinInput).toBeDefined();
    expect(confirmPinInput).toBeDefined();
    if (!pinInput || !confirmPinInput) throw new Error('PIN inputs not found');
    const submitBtn = screen.getByRole('button', { name: /استعادة ودخول/ });

    fireEvent.change(codeInput, { target: { value: 'REC-1234-5678-90AB-CDEF' } });
    fireEvent.change(pinInput, { target: { value: '482915' } });
    fireEvent.change(confirmPinInput, { target: { value: '482915' } });

    await act(async () => {
      fireEvent.click(submitBtn);
    });

    expect(mockRecoverOwner).toHaveBeenCalledWith('REC-1234-5678-90AB-CDEF', '482915');
    expect(onLogin).toHaveBeenCalledTimes(1);
  });

  it('k) shows owner-specific recovery help text and renders at least 6 dots (UX-01)', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/users/for-login') {
        return Promise.resolve({
          ok: true,
          json: async () => [{ id: 1, fullName: 'Younes Owner' }],
        } as unknown as Response);
      }
      if (url === '/api/auth/owner') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true, owner: { id: 1, fullName: 'Younes Owner' } }),
        } as unknown as Response);
      }
      return Promise.reject(new Error('Unknown'));
    });

    const { container } = render(<PinLogin onLogin={vi.fn()} />);

    expect(await screen.findByText('Younes Owner')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Younes Owner'));

    expect(
      screen.getByText('نسيت الرمز؟ استخدم رمز الاستعادة بالأسفل أو أمر الطرفية CLI.')
    ).toBeInTheDocument();

    const dots = container.querySelectorAll('.rounded-full.w-4.h-4');
    expect(dots.length).toBe(6);
  });

  it('l) legacy 4-digit PIN can still be submitted (server forces change after login)', async () => {
    mockLoginWithPin.mockResolvedValue({ ok: true });
    render(<PinLogin onLogin={vi.fn()} />);
    fireEvent.click(await screen.findByText('Admin'));
    for (const k of ['1', '5', '9', '3']) fireEvent.keyDown(window, { key: k });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(mockLoginWithPin).toHaveBeenCalledWith(1, '1593');
  });

  it('m) fewer than 4 digits: Enter shows a message and sends nothing; login button disabled', async () => {
    render(<PinLogin onLogin={vi.fn()} />);
    fireEvent.click(await screen.findByText('Admin'));
    expect(screen.getByRole('button', { name: 'دخول' })).toBeDisabled();
    for (const k of ['1', '5']) fireEvent.keyDown(window, { key: k });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(mockLoginWithPin).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('4 أرقام على الأقل');
  });

  it('n) users list fails but owner resolves -> owner is still listed and selectable', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/users/for-login') {
        return Promise.resolve({ ok: false, json: async () => ({}) } as unknown as Response);
      }
      if (url === '/api/auth/owner') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true, owner: { id: 1, fullName: 'Younes Owner' } }),
        } as unknown as Response);
      }
      return Promise.reject(new Error('Unknown'));
    });
    render(<PinLogin onLogin={vi.fn()} />);
    expect(await screen.findByText('أهلاً، Younes Owner')).toBeInTheDocument();
    expect(screen.queryByText('لا يوجد مستخدمون نشطون')).toBeNull();
  });

  it('o) users and owner both fail -> error with retry', async () => {
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve({ ok: false, json: async () => ({}) } as unknown as Response)
    );
    render(<PinLogin onLogin={vi.fn()} />);
    expect(await screen.findByText('تعذّر جلب قائمة المستخدمين')).toBeInTheDocument();
  });

  it('p) inactive account code shows a specific message', async () => {
    mockLoginWithPin.mockResolvedValueOnce({ ok: false, code: 'USER_INACTIVE' });
    render(<PinLogin onLogin={vi.fn()} />);
    fireEvent.click(await screen.findByText('Admin'));
    for (const k of ['1', '5', '9', '3']) fireEvent.keyDown(window, { key: k });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(screen.getByRole('alert')).toHaveTextContent('هذا الحساب غير متاح');
  });

  it('q) converts Eastern Arabic keyboard digits (١٥٩٣) and submits successfully', async () => {
    mockLoginWithPin.mockResolvedValue({ ok: true });
    render(<PinLogin onLogin={vi.fn()} />);
    fireEvent.click(await screen.findByText('Admin'));
    for (const k of ['١', '٥', '٩', '٣']) fireEvent.keyDown(window, { key: k });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(mockLoginWithPin).toHaveBeenCalledWith(1, '1593');
  });

  it('r) supports pasting a PIN from clipboard into the input', async () => {
    mockLoginWithPin.mockResolvedValue({ ok: true });
    render(<PinLogin onLogin={vi.fn()} />);
    fireEvent.click(await screen.findByText('Admin'));

    fireEvent.paste(window, {
      clipboardData: {
        getData: (type: string) => (type === 'text' ? '839174' : ''),
      },
    });

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(mockLoginWithPin).toHaveBeenCalledWith(1, '839174');
  });

  it('s) pressing Escape closes the owner recovery modal', async () => {
    render(<PinLogin onLogin={vi.fn()} />);
    fireEvent.click(await screen.findByText('Admin'));

    const recoveryBtn = screen.getByText('استعادة رمز المالك (Single-use Code)');
    await act(async () => {
      fireEvent.click(recoveryBtn);
    });
    expect(screen.getByText('استعادة رمز المالك')).toBeInTheDocument();

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    await waitFor(() => {
      expect(screen.queryByText('استعادة رمز المالك')).toBeNull();
    });
  });
});
