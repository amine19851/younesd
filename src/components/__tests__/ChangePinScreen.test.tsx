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
});
