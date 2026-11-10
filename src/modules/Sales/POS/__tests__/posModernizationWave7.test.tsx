import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CustomerDisplayPairModal } from '../components/CustomerDisplayPairModal';
import {
  broadcastCartToCustomerDisplay,
  subscribeToCustomerDisplay,
  resetCustomerDisplaySocket,
  type CustomerDisplayPayload,
  type ConnectionStatus,
} from '../../../../shared/utils/customerDisplaySocket';
import * as clientModule from '../../../../api/client';

// Mock audio utils
vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playSuccess: vi.fn(),
    playError: vi.fn(),
    playClick: vi.fn(),
    playAdd: vi.fn(),
  },
}));

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('POS Modernization Wave 7 - Hybrid Customer Display & Wireless Tablet Pairing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetCustomerDisplaySocket();
  });

  afterEach(() => {
    resetCustomerDisplaySocket();
  });

  describe('CustomerDisplayPairModal Component', () => {
    it('renders modal with QR code, instructions, and correct LAN URL when open', async () => {
      vi.spyOn(clientModule, 'apiFetch').mockResolvedValueOnce({ ip: '192.168.1.100' });

      render(<CustomerDisplayPairModal isOpen={true} onClose={vi.fn()} />);

      expect(screen.getByText('ربط شاشة ثانية / تابلت العميل')).toBeInTheDocument();
      expect(screen.getByText('امسح الرمز بكاميرا التابلت أو الهاتف')).toBeInTheDocument();
      expect(
        screen.getByText(/تأكد من اتصال جهاز التابلت بنفس شبكة الـ Wi-Fi/)
      ).toBeInTheDocument();

      await waitFor(() => {
        const input = screen.getByDisplayValue(/192\.168\.1\.100.*\/customer-display/);
        expect(input).toBeInTheDocument();
      });
    });

    it('copies the customer display URL to clipboard when copy button is clicked', async () => {
      vi.spyOn(clientModule, 'apiFetch').mockResolvedValueOnce({ ip: '192.168.1.50' });

      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, {
        clipboard: {
          writeText: writeTextMock,
        },
      });

      render(<CustomerDisplayPairModal isOpen={true} onClose={vi.fn()} />);

      await waitFor(() => {
        expect(screen.getByText('نسخ الرابط')).toBeInTheDocument();
      });

      const copyBtn = screen.getByText('نسخ الرابط');
      fireEvent.click(copyBtn);

      await waitFor(() => {
        expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining('192.168.1.50'));
        expect(screen.getByText('تم النسخ')).toBeInTheDocument();
      });
    });

    it('calls window.open when "فتح شاشة محلية منفصلة" is clicked', () => {
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

      render(<CustomerDisplayPairModal isOpen={true} onClose={vi.fn()} />);

      const openBtn = screen.getByText('فتح شاشة محلية منفصلة');
      fireEvent.click(openBtn);

      expect(openSpy).toHaveBeenCalledWith(
        '/customer-display',
        'CustomerDisplay',
        expect.stringContaining('width=1024')
      );
    });

    it('closes modal when Escape key is pressed', () => {
      const onCloseMock = vi.fn();
      render(<CustomerDisplayPairModal isOpen={true} onClose={onCloseMock} />);

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onCloseMock).toHaveBeenCalledTimes(1);
    });

    it('closes modal when close button is clicked', () => {
      const onCloseMock = vi.fn();
      render(<CustomerDisplayPairModal isOpen={true} onClose={onCloseMock} />);

      const closeButtons = screen.getAllByRole('button', { name: /إغلاق/i });
      const targetBtn = closeButtons[0];
      expect(targetBtn).toBeDefined();
      if (targetBtn) {
        fireEvent.click(targetBtn);
      }
      expect(onCloseMock).toHaveBeenCalled();
    });

    it('does not render when isOpen is false', () => {
      render(<CustomerDisplayPairModal isOpen={false} onClose={vi.fn()} />);
      expect(screen.queryByText('ربط شاشة ثانية / تابلت العميل')).not.toBeInTheDocument();
    });
  });

  describe('customerDisplaySocket Utility', () => {
    it('broadcasts cart payload to BroadcastChannel with timestamp', () => {
      let postedData: CustomerDisplayPayload | null = null;
      class MockBroadcastChannel {
        name: string;
        constructor(name: string) {
          this.name = name;
        }
        postMessage(data: unknown) {
          postedData = data as CustomerDisplayPayload;
        }
        close() {}
      }
      vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

      broadcastCartToCustomerDisplay({
        cart: [{ cartItemId: 'c-1', name: 'عصير تفاح', price: 150, qty: 1 }],
        total: 150,
        isReturnMode: false,
        discount: 0,
      });

      expect(postedData).not.toBeNull();
      const nonNullPosted = postedData as unknown as CustomerDisplayPayload;
      expect(nonNullPosted.total).toBe(150);
      expect(nonNullPosted.cart[0]?.name).toBe('عصير تفاح');
      expect(Number(nonNullPosted.updatedAt)).toBeGreaterThan(0);
    });

    it('subscribes and receives local updates from BroadcastChannel', () => {
      let bcHandler: ((event: { data: CustomerDisplayPayload }) => void) | null = null;
      class MockBroadcastChannel {
        name: string;
        constructor(name: string) {
          this.name = name;
        }
        set onmessage(handler: (event: { data: CustomerDisplayPayload }) => void) {
          bcHandler = handler;
        }
        close() {}
      }
      vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

      const onDataMock = vi.fn();
      let currentStatus: ConnectionStatus = 'connecting';
      const unsubscribe = subscribeToCustomerDisplay(
        data => onDataMock(data),
        status => {
          currentStatus = status;
        }
      );

      act(() => {
        bcHandler?.({
          data: {
            cart: [{ cartItemId: 'c-2', name: 'بسكويت شوكولاتة', price: 80, qty: 2 }],
            total: 160,
            isReturnMode: false,
            discount: 0,
            updatedAt: 1000,
          },
        });
      });

      expect(onDataMock).toHaveBeenCalledTimes(1);
      const firstCall = onDataMock.mock.calls[0];
      expect(firstCall).toBeDefined();
      if (firstCall) {
        expect((firstCall[0] as CustomerDisplayPayload).total).toBe(160);
      }
      expect(currentStatus).toBe('connected_local');

      unsubscribe();
    });

    it('drops out-of-order older timestamps to preserve strictly monotonic cart state', () => {
      let bcHandler: ((event: { data: CustomerDisplayPayload }) => void) | null = null;
      class MockBroadcastChannel {
        name: string;
        constructor(name: string) {
          this.name = name;
        }
        set onmessage(handler: (event: { data: CustomerDisplayPayload }) => void) {
          bcHandler = handler;
        }
        close() {}
      }
      vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);

      const receivedTotals: number[] = [];
      const unsubscribe = subscribeToCustomerDisplay(data => {
        receivedTotals.push(data.total);
      });

      act(() => {
        bcHandler?.({
          data: {
            cart: [],
            total: 300,
            isReturnMode: false,
            discount: 0,
            updatedAt: 2000,
          },
        });
      });

      // Older timestamp (1500 < 2000) arrived delayed over network/channel
      act(() => {
        bcHandler?.({
          data: {
            cart: [],
            total: 100,
            isReturnMode: false,
            discount: 0,
            updatedAt: 1500,
          },
        });
      });

      expect(receivedTotals).toEqual([300]);
      unsubscribe();
    });
  });
});
