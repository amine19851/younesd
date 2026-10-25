import { renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useBeforeUnloadGuard } from '../useBeforeUnloadGuard';

describe('useBeforeUnloadGuard Hook (ARCH-1 PR1)', () => {
  let addEventListenerSpy: ReturnType<typeof vi.spyOn>;
  let removeEventListenerSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    addEventListenerSpy = vi.spyOn(window, 'addEventListener');
    removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');
  });

  afterEach(() => {
    addEventListenerSpy.mockRestore();
    removeEventListenerSpy.mockRestore();
  });

  it('does NOT register beforeunload listener when unsentCount is 0', () => {
    renderHook(() => useBeforeUnloadGuard(0));
    expect(addEventListenerSpy).not.toHaveBeenCalledWith('beforeunload', expect.any(Function));
  });

  it('registers beforeunload listener when unsentCount > 0', () => {
    renderHook(() => useBeforeUnloadGuard(2));
    expect(addEventListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
  });

  it('removes listener when unmounted or when count transitions to 0', () => {
    const { rerender, unmount } = renderHook(({ count }) => useBeforeUnloadGuard(count), {
      initialProps: { count: 3 },
    });

    expect(addEventListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));

    // Transition to 0
    rerender({ count: 0 });
    expect(removeEventListenerSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));

    // Clean up
    unmount();
  });

  it('sets returnValue and calls preventDefault when beforeunload fires with unsentCount > 0', () => {
    renderHook(() => useBeforeUnloadGuard(5));

    const handler = addEventListenerSpy.mock.calls.find(
      (call: [string, ...unknown[]]) => call[0] === 'beforeunload'
    )?.[1] as ((e: BeforeUnloadEvent) => void) | undefined;
    expect(handler).toBeDefined();
    if (!handler) throw new Error('handler must be defined');

    const mockEvent = {
      preventDefault: vi.fn(),
      returnValue: undefined as unknown,
    } as unknown as BeforeUnloadEvent;

    handler(mockEvent);

    expect(mockEvent.preventDefault).toHaveBeenCalled();
    expect(mockEvent.returnValue).toBe('');
  });
});
