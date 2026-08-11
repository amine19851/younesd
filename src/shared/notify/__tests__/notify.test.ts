import { describe, it, expect, vi, beforeEach } from 'vitest';
import { notify, notifyError } from '../index';
import toast from 'react-hot-toast';

vi.mock('react-hot-toast', () => {
  const mockToast = vi.fn();
  (mockToast as unknown as Record<string, ReturnType<typeof vi.fn>>).success = vi.fn();
  (mockToast as unknown as Record<string, ReturnType<typeof vi.fn>>).error = vi.fn();
  return {
    default: mockToast,
  };
});

describe('notify', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls toast.success with correct options', () => {
    notify.success('success test');
    expect(toast.success).toHaveBeenCalledWith(
      'success test',
      expect.objectContaining({
        duration: 3000,
        position: 'top-center',
        style: { direction: 'rtl' },
      })
    );
  });

  it('calls toast.error with correct options', () => {
    notify.error('error test');
    expect(toast.error).toHaveBeenCalledWith(
      'error test',
      expect.objectContaining({
        duration: 5000,
        position: 'top-center',
      })
    );
  });

  it('calls toast for warning with correct icon', () => {
    notify.warning('warning test');
    expect(toast).toHaveBeenCalledWith(
      'warning test',
      expect.objectContaining({
        duration: 4000,
        icon: '⚠️',
      })
    );
  });

  it('calls toast for info with correct icon', () => {
    notify.info('info test');
    expect(toast).toHaveBeenCalledWith(
      'info test',
      expect.objectContaining({
        duration: 4000,
        icon: 'ℹ️',
      })
    );
  });
});

describe('notifyError', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('extracts message from Error object', () => {
    const error = new Error('Database connection failed');
    const msg = notifyError(error);
    expect(msg).toBe('Database connection failed');
    expect(toast.error).toHaveBeenCalledWith('Database connection failed', expect.any(Object));
  });

  it('extracts message from string', () => {
    const msg = notifyError('String error');
    expect(msg).toBe('String error');
    expect(toast.error).toHaveBeenCalledWith('String error', expect.any(Object));
  });

  it('uses fallback for unknown types', () => {
    const msg = notifyError({ some: 'object' });
    expect(msg).toBe('حدث خطأ غير متوقع');
    expect(toast.error).toHaveBeenCalledWith('حدث خطأ غير متوقع', expect.any(Object));
  });
});
