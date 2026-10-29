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

    // Step 0: Current PIN (4 dots)
    let dots = container.querySelectorAll('.rounded-full.w-4.h-4');
    expect(dots.length).toBe(4);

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

  it('supports keyboard with Arabic-Indic numerals, Delete key, and NumpadEnter', async () => {
    render(<ChangePinScreen onSuccess={vi.fn()} />);

    // Step 0: type current PIN via Arabic-Indic numeral keys + Delete key test
    fireEvent.keyDown(window, { key: '١' });
    fireEvent.keyDown(window, { key: '٢' });
    fireEvent.keyDown(window, { key: '٩' }); // accidental 9
    fireEvent.keyDown(window, { key: 'Delete' }); // delete 9
    fireEvent.keyDown(window, { key: '٣' });
    fireEvent.keyDown(window, { key: '٤' });

    // Press NumpadEnter to proceed to step 1
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Unidentified', code: 'NumpadEnter' });
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    expect(screen.getByText('أدخل الرمز السري الجديد')).not.toBeNull();
  });
});
