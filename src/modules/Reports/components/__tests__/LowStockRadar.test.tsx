import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { LowStockRadar } from '../LowStockRadar';
import type { LowStockItem } from '../../../../schemas/reports';

describe('LowStockRadar', () => {
  const sampleItems: LowStockItem[] = [
    {
      id: 'prod-1',
      name: 'حليب الصباح 1ل',
      barcode: '6131234567890',
      category: 'ألبان',
      shopStock: 3,
      warehouseStock: 2,
      totalStock: 5,
      minStock: 20,
      buyPrice: 100,
      sellPrice: 120,
    },
    {
      id: 'prod-2',
      name: 'سكر بودرة',
      barcode: '6139876543210',
      category: 'تموين',
      shopStock: 0,
      warehouseStock: 0,
      totalStock: 0,
      minStock: 15,
      buyPrice: 80,
      sellPrice: 100,
    },
  ];

  it('renders loading state correctly', () => {
    render(<LowStockRadar items={[]} isLoading={true} />);
    expect(screen.getByText('جاري فحص أرصدة المخزون...')).toBeDefined();
  });

  it('renders error state correctly', () => {
    render(<LowStockRadar items={[]} isLoading={false} error="فشل الاتصال بقاعدة البيانات" />);
    expect(screen.getByText('فشل الاتصال بقاعدة البيانات')).toBeDefined();
  });

  it('renders safe empty state when no items are low in stock', () => {
    render(<LowStockRadar items={[]} isLoading={false} />);
    expect(screen.getByText('المخزون في وضع آمن وممتاز')).toBeDefined();
  });

  it('renders items table and printable layout when low stock items exist', () => {
    const onRefresh = vi.fn();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(<LowStockRadar items={sampleItems} isLoading={false} onRefresh={onRefresh} />);

    expect(screen.getByText('رادار نواقص المخزون')).toBeDefined();
    expect(screen.getAllByText('حليب الصباح 1ل').length).toBeGreaterThan(0);
    expect(screen.getAllByText('سكر بودرة').length).toBeGreaterThan(0);
    expect(screen.getByText('2 صنف بحاجة لإعادة طلب')).toBeDefined();

    // Trigger print
    const printBtn = screen.getByText('طباعة قائمة النواقص');
    fireEvent.click(printBtn);
    expect(printSpy).toHaveBeenCalled();

    // Trigger refresh
    const refreshBtn = screen.getByTitle('تحديث رادار النواقص');
    fireEvent.click(refreshBtn);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    printSpy.mockRestore();
  });

  it('virtualizes large low-stock lists and mounts print area lazily only on print', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const largeItems: LowStockItem[] = Array.from({ length: 150 }, (_, idx) => ({
      id: `low-${idx + 1}`,
      name: `منتج ناقص ${idx + 1}`,
      barcode: `613000${String(idx + 1).padStart(4, '0')}`,
      category: 'مواد غذائية',
      shopStock: 1,
      warehouseStock: 0,
      totalStock: 1,
      minStock: 10,
      buyPrice: 50,
      sellPrice: 80,
    }));

    const { container } = render(<LowStockRadar items={largeItems} isLoading={false} />);

    // Screen table is bounded (slice fallback <= 30 instead of all 150)
    const renderedRows = container.querySelectorAll('tbody tr[data-index]');
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThan(150);

    // Printable DOM is not duplicated while idle on screen
    expect(container.querySelector('.print-area')).toBeNull();

    // Clicking print mounts printable table cleanly, then afterprint unmounts it
    fireEvent.click(screen.getByText('طباعة قائمة النواقص'));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.print-area')).not.toBeNull();
    expect(container.querySelectorAll('.print-area tbody tr').length).toBe(150);

    fireEvent(window, new Event('afterprint'));
    expect(container.querySelector('.print-area')).toBeNull();
    printSpy.mockRestore();
  });
});
