import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ImportCenterSettings from '../ImportCenterSettings';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

describe('ImportCenterSettings', () => {
  it('processes a file correctly when uploaded', async () => {
    render(<ImportCenterSettings />);

    // Find file input
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeDefined();

    const file = new File(['name,price,barcode\nTest,100,12345'], 'products.csv', {
      type: 'text/csv',
    });

    Object.defineProperty(input, 'files', {
      value: [file],
    });

    fireEvent.change(input);

    await waitFor(() => {
      expect(screen.getByText('Test')).toBeDefined();
    });

    // Mock API
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ inserted: 1, errors: [] }),
    });

    // Click confirm
    const confirmBtn = screen.getByText('تأكيد الاستيراد');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });
  });
});
