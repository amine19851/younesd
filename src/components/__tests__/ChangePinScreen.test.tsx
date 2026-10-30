import 'fake-indexeddb/auto';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ChangePinScreen from '../ChangePinScreen';
import { describe, it, beforeEach, afterEach, expect, vi } from 'vitest';

describe('ChangePinScreen', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const enterPin = async (pin: string) => {
    for (const digit of pin) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: digit }));
        vi.advanceTimersByTime(250);
        await Promise.resolve(); // flush promises
      });
    }
    await act(async () => {
      const nextBtn = screen.getByRole('button', { name: /(التالي|تأكيد وتغيير الرمز السري)/i });
      fireEvent.click(nextBtn);
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });
  };

  it('shows weak pin message and resets to step 1 keeping current pin', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ code: 'PIN_TOO_WEAK' }),
    } as unknown as Response);

    render(<ChangePinScreen onSuccess={vi.fn()} />);

    // Step 0: Current PIN
    await enterPin('1234');
    expect(screen.getByText('أدخل الرمز السري الجديد')).not.toBeNull();

    // Step 1: New PIN (must be at least 6 digits to proceed)
    await enterPin('111111');
    expect(screen.getByText('تأكيد الرمز السري الجديد')).not.toBeNull();

    // Step 2: Confirm PIN
    await enterPin('111111');

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('الرمز ضعيف جداً (متكرر أو متسلسل)')).not.toBeNull();

    // Should be back to Step 1
    expect(screen.getByText('أدخل الرمز السري الجديد')).not.toBeNull();
  });

  it('shows unchanged message and resets to step 1 keeping current pin', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ code: 'PIN_UNCHANGED' }),
    } as unknown as Response);

    render(<ChangePinScreen onSuccess={vi.fn()} />);

    await enterPin('123456');
    await enterPin('123456');
    await enterPin('123456');

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('يجب أن يختلف الرمز الجديد عن القديم')).not.toBeNull();
    expect(screen.getByText('أدخل الرمز السري الجديد')).not.toBeNull();
  });

  it('step 1 disables next button until 6 digits entered and renders at least 6 dots (UX-01)', async () => {
    const { container } = render(<ChangePinScreen onSuccess={vi.fn()} />);

    // Step 0: Current PIN renders at least 6 dots to match system policy (UX-01)
    let dots = container.querySelectorAll('.rounded-full.w-4.h-4');
    expect(dots.length).toBe(6);

    await enterPin('1234');
    expect(screen.getByText('أدخل الرمز السري الجديد')).not.toBeNull();

    // Step 1: New PIN should have at least 6 dots
    dots = container.querySelectorAll('.rounded-full.w-4.h-4');
    expect(dots.length).toBe(6);

    const nextBtn = screen.getByRole('button', { name: 'التالي' });
    expect(nextBtn).toBeDisabled();

    // Enter 5 digits
    for (const digit of ['9', '8', '7', '1', '2']) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: digit }));
        vi.advanceTimersByTime(250);
        await Promise.resolve();
      });
    }
    expect(nextBtn).toBeDisabled();

    // Enter 6th digit -> becomes enabled
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '3' }));
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });
    expect(nextBtn).not.toBeDisabled();
  });

  it('offers a logout button so the user is never trapped on the forced-change screen', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 204 } as unknown as Response);
    render(<ChangePinScreen onSuccess={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'تسجيل الخروج' }));
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('expired session (401) logs out instead of showing a generic error', async () => {
    vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/change-pin') {
        return Promise.resolve({
          ok: false,
          status: 401,
          json: async () => ({ code: 'UNAUTHENTICATED' }),
        } as unknown as Response);
      }
      return Promise.resolve({ ok: true, status: 204 } as unknown as Response);
    });
    render(<ChangePinScreen onSuccess={vi.fn()} />);
    await enterPin('1234');
    await enterPin('482915');
    await enterPin('482915');
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/logout',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('skips step 0 when initialCurrentPin is supplied, starting directly at step 1', async () => {
    render(<ChangePinScreen initialCurrentPin="839174" onSuccess={vi.fn()} />);
    expect(screen.getByText('أدخل الرمز السري الجديد')).toBeInTheDocument();
    expect(screen.getByText('الخطوة 1 من 2')).toBeInTheDocument();
    expect(screen.queryByText('أدخل الرمز السري الحالي')).toBeNull();
  });

  it('allows moving back from step 2 to step 1 using the "رجوع" button', async () => {
    render(<ChangePinScreen initialCurrentPin="839174" onSuccess={vi.fn()} />);
    // Step 1: enter new pin
    await enterPin('482915');
    expect(screen.getByText('تأكيد الرمز السري الجديد')).toBeInTheDocument();
    expect(screen.getByText('الخطوة 2 من 2')).toBeInTheDocument();

    // Click back button
    const backBtn = screen.getByRole('button', { name: 'رجوع' });
    fireEvent.click(backBtn);

    // Should return to step 1
    expect(screen.getByText('أدخل الرمز السري الجديد')).toBeInTheDocument();
    expect(screen.getByText('الخطوة 1 من 2')).toBeInTheDocument();
  });

  it('supports Eastern Arabic numerals from physical keyboard (١٢٣٤٥٦)', async () => {
    render(<ChangePinScreen initialCurrentPin="839174" onSuccess={vi.fn()} />);
    // Type Eastern Arabic digits: ٤ ٨ ٢ ٩ ١ ٥
    for (const d of ['٤', '٨', '٢', '٩', '١', '٥']) {
      fireEvent.keyDown(window, { key: d });
    }
    const nextBtn = screen.getByRole('button', { name: 'التالي' });
    expect(nextBtn).not.toBeDisabled();
  });

  it('resets cleanly to step 1 of 3 (not step 0) if server rejects current pin with INVALID_PIN', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ code: 'INVALID_PIN' }),
    } as unknown as Response);

    render(<ChangePinScreen initialCurrentPin="000000" onSuccess={vi.fn()} />);

    // Starts in direct mode (step 1 of 2)
    expect(screen.getByText('الخطوة 1 من 2')).toBeInTheDocument();
    await enterPin('482915');
    expect(screen.getByText('الخطوة 2 من 2')).toBeInTheDocument();
    await enterPin('482915');

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Server returned INVALID_PIN -> MUST reset to Step 1 of 3 (never Step 0 of 2)
    expect(screen.getByText('الخطوة 1 من 3')).toBeInTheDocument();
    expect(screen.queryByText(/الخطوة 0/)).toBeNull();
    expect(screen.getByText('أدخل الرمز السري الحالي')).toBeInTheDocument();
    expect(
      screen.getByText('الرمز السري الحالي غير صحيح. يرجى إدخال رمز الدخول مجدداً')
    ).toBeInTheDocument();
  });
});
