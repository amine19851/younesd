import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import CustomerDisplay from '../CustomerDisplay';
import { formatDZD } from '../../shared/utils/format';

describe('CustomerDisplay Component', () => {
  let messageHandler: ((event: { data: unknown }) => void) | null = null;
  const mockClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    messageHandler = null;

    // Mock BroadcastChannel
    class MockBroadcastChannel {
      name: string;
      constructor(name: string) {
        this.name = name;
      }
      set onmessage(handler: (event: { data: unknown }) => void) {
        messageHandler = handler;
      }
      close = mockClose;
    }

    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
  });

  it('renders default welcome screen and empty cart state', () => {
    render(<CustomerDisplay />);

    expect(screen.getByText('مرحباً بك في سوبر ماركت المستقبل')).toBeInTheDocument();
    expect(screen.getByText('مشترياتك')).toBeInTheDocument();
    expect(screen.getByText('السلة فارغة حالياً')).toBeInTheDocument();
    expect(screen.getByText(formatDZD(0))).toBeInTheDocument();
  });

  it('updates cart items and total when broadcast message is received', () => {
    render(<CustomerDisplay />);

    act(() => {
      messageHandler?.({
        data: {
          cart: [
            {
              cartItemId: 'item-1',
              name: 'حليب كانديا 1 لتر',
              price: 150,
              qty: 2,
            },
            {
              cartItemId: 'item-2',
              name: 'جبن بريدل',
              price: 320,
              qty: 1,
            },
          ],
          total: 620,
          isReturnMode: false,
          discount: 0,
        },
      });
    });

    expect(screen.getByText('حليب كانديا 1 لتر')).toBeInTheDocument();
    expect(screen.getByText('جبن بريدل')).toBeInTheDocument();
    expect(screen.getByText(formatDZD(620))).toBeInTheDocument();
  });

  it('shows return mode when broadcast sends isReturnMode: true', () => {
    render(<CustomerDisplay />);

    act(() => {
      messageHandler?.({
        data: {
          cart: [
            {
              cartItemId: 'item-1',
              name: 'عصير برتقال',
              price: 120,
              qty: 1,
            },
          ],
          total: 120,
          isReturnMode: true,
          discount: 0,
        },
      });
    });

    expect(screen.getByText('عملية إرجاع')).toBeInTheDocument();
  });

  it('closes broadcast channel on unmount', () => {
    const { unmount } = render(<CustomerDisplay />);
    unmount();
    expect(mockClose).toHaveBeenCalled();
  });
});
