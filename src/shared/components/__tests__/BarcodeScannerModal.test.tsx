import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { BarcodeScannerModal } from '../BarcodeScannerModal';

const mockStart = vi.fn();
const mockStop = vi.fn();
const mockClear = vi.fn();

vi.mock('html5-qrcode', () => {
  class MockHtml5Qrcode {
    start = mockStart;
    stop = mockStop;
    clear = mockClear;
    isScanning = true;
  }
  return {
    Html5Qrcode: MockHtml5Qrcode,
  };
});

vi.mock('../../utils/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

describe('BarcodeScannerModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStart.mockResolvedValue(undefined);
    mockStop.mockResolvedValue(undefined);
    mockClear.mockReturnValue(undefined);
  });

  it('renders nothing when isOpen is false', () => {
    const handleClose = vi.fn();
    const handleScan = vi.fn();

    const { container } = render(
      <BarcodeScannerModal isOpen={false} onClose={handleClose} onScan={handleScan} />
    );

    expect(container.firstChild).toBeNull();
  });

  it('renders modal with title and reader container when isOpen is true', async () => {
    const handleClose = vi.fn();
    const handleScan = vi.fn();

    render(
      <BarcodeScannerModal
        isOpen={true}
        onClose={handleClose}
        onScan={handleScan}
        title="مسح الكاميرا"
      />
    );

    expect(screen.getByText('مسح الكاميرا')).toBeInTheDocument();
    expect(
      screen.getByText('وجّه الكاميرا نحو الباركود أو الـ QR للالتقاط التلقائي')
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(mockStart).toHaveBeenCalled();
    });
  });

  it('handles scan success and closes modal', async () => {
    const handleClose = vi.fn();
    const handleScan = vi.fn();

    let scanCallback: ((text: string) => void) | undefined;
    mockStart.mockImplementation((_camera, _config, onSuccess) => {
      scanCallback = onSuccess;
      return Promise.resolve();
    });

    render(<BarcodeScannerModal isOpen={true} onClose={handleClose} onScan={handleScan} />);

    await waitFor(() => {
      expect(mockStart).toHaveBeenCalled();
    });

    // Simulate scanning a barcode
    scanCallback?.('6131234567890');

    expect(handleScan).toHaveBeenCalledWith('6131234567890');
    expect(handleClose).toHaveBeenCalled();
  });

  it('shows error message if camera access fails', async () => {
    const handleClose = vi.fn();
    const handleScan = vi.fn();

    mockStart.mockRejectedValue(new Error('Permission denied'));

    render(<BarcodeScannerModal isOpen={true} onClose={handleClose} onScan={handleScan} />);

    await waitFor(() => {
      expect(screen.getByText(/تعذر الوصول إلى الكاميرا/i)).toBeInTheDocument();
    });
  });

  it('calls onClose when close button is clicked', () => {
    const handleClose = vi.fn();
    const handleScan = vi.fn();

    render(<BarcodeScannerModal isOpen={true} onClose={handleClose} onScan={handleScan} />);

    const closeBtn = screen.getByTitle('إغلاق');
    fireEvent.click(closeBtn);

    expect(handleClose).toHaveBeenCalled();
  });

  it('does not restart the camera when parent re-renders with new inline callback identities', async () => {
    let scanCallback: ((text: string) => void) | undefined;
    mockStart.mockImplementation((_camera, _config, onSuccess) => {
      scanCallback = onSuccess;
      return Promise.resolve();
    });

    const firstScan = vi.fn();
    const firstClose = vi.fn();
    const secondScan = vi.fn();
    const secondClose = vi.fn();

    const { rerender } = render(
      <BarcodeScannerModal isOpen={true} onClose={firstClose} onScan={firstScan} />
    );

    await waitFor(() => {
      expect(mockStart).toHaveBeenCalledTimes(1);
    });

    rerender(<BarcodeScannerModal isOpen={true} onClose={secondClose} onScan={secondScan} />);
    rerender(
      <BarcodeScannerModal
        isOpen={true}
        onClose={() => secondClose()}
        onScan={v => secondScan(v)}
      />
    );

    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockStop).not.toHaveBeenCalled();

    scanCallback?.('613999111222');
    expect(secondScan).toHaveBeenCalledWith('613999111222');
    expect(secondClose).toHaveBeenCalled();
    expect(firstScan).not.toHaveBeenCalled();
  });

  it('stops and clears the camera immediately if unmounted while scanner.start() is still pending', async () => {
    let resolveStart!: () => void;
    mockStart.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveStart = resolve;
        })
    );

    const { unmount } = render(
      <BarcodeScannerModal isOpen={true} onClose={vi.fn()} onScan={vi.fn()} />
    );

    await waitFor(() => {
      expect(mockStart).toHaveBeenCalledTimes(1);
    });

    // Unmount before start() finishes resolving
    unmount();
    resolveStart();

    await waitFor(() => {
      expect(mockStop).toHaveBeenCalled();
      expect(mockClear).toHaveBeenCalled();
    });
  });
});
