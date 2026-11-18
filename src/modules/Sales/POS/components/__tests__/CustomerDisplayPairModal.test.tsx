import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CustomerDisplayPairModal } from '../CustomerDisplayPairModal';
import { apiFetch } from '../../../../../api/client';

vi.mock('../../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('../../../../../shared/utils/audioUtils', () => ({
  posSounds: { playAdd: vi.fn(), playSuccess: vi.fn(), playError: vi.fn() },
}));

vi.mock('../../../../../shared/components/Modal', () => ({
  Modal: ({
    isOpen,
    children,
  }: {
    isOpen: boolean;
    children: React.ReactNode;
    onClose?: () => void;
    title?: React.ReactNode;
    maxWidth?: string;
  }) => (isOpen ? <div data-testid="pair-modal">{children}</div> : null),
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => <div data-testid="qr-code">{value}</div>,
}));

describe('CustomerDisplayPairModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches LAN IP from /api/system/network and updates the pairing URL', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ ip: '192.168.1.44' });

    render(<CustomerDisplayPairModal isOpen={true} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith('/api/system/network');
    });

    await waitFor(() => {
      expect(screen.getByTestId('qr-code')).toHaveTextContent('192.168.1.44');
    });
  });
});
