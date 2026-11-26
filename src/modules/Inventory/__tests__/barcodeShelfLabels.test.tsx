import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { encodeCode128 } from '../../../shared/utils/barcode128';
import { Barcode128 } from '../../../shared/components/Barcode128';
import { ShelfLabel } from '../components/labels/ShelfLabel';
import { BarcodeLabelsModal } from '../components/labels/BarcodeLabelsModal';
import { useStore } from '../../../store/useStore';
import type { Product } from '../../../shared/types';

vi.mock('../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  },
}));

describe('Barcode & Shelf Labels Module (P3)', () => {
  const mockProductA: Product = {
    id: 101,
    barcode: '6130123456789',
    name: 'حليب كانديا 1 لتر',
    category: 'مشتقات الحليب',
    shopStock: 30,
    warehouseStock: 50,
    minStock: 5,
    buyPrice: 110,
    sellPrice: 130,
    wholesalePrice: 125,
  };

  const mockProductB: Product = {
    id: 102,
    barcode: '6139876543210',
    name: 'قهوة فاميكو 250 غرام',
    category: 'بقالة عامة',
    shopStock: 15,
    warehouseStock: 20,
    minStock: 2,
    buyPrice: 220,
    sellPrice: 260,
    wholesalePrice: 245,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      products: [mockProductA, mockProductB],
      settings: {
        storeName: 'سوبرماركت النجمة',
      } as unknown as ReturnType<typeof useStore.getState>['settings'],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Code-128 Barcode Engine', () => {
    it('encodes barcode string into valid vector bars and total modules', () => {
      const result = encodeCode128('6130123456789');
      expect(result.text).toBe('6130123456789');
      expect(result.totalModules).toBeGreaterThan(50);
      expect(result.bars.length).toBeGreaterThan(10);
      result.bars.forEach(bar => {
        expect(bar.width).toBeGreaterThanOrEqual(1);
        expect(bar.x).toBeGreaterThanOrEqual(0);
      });
    });

    it('falls back safely for empty string', () => {
      const result = encodeCode128('');
      expect(result.text).toBe('000000');
      expect(result.bars.length).toBeGreaterThan(0);
    });

    it('renders Barcode128 SVG component with crisp rendering and quiet zone', () => {
      const { container } = render(<Barcode128 value="6130123456789" height={30} />);
      const svg = container.querySelector('svg');
      expect(svg).toBeDefined();
      expect(svg?.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');
      expect(svg?.getAttribute('viewBox')).toMatch(/^-10 0 \d+ 30$/);
      expect(svg?.querySelectorAll('rect').length).toBeGreaterThan(10);
      expect(screen.getByText('6130123456789')).toBeDefined();
    });

    it('uses compact Code 128C pairs for numeric barcodes', () => {
      const numeric = encodeCode128('6130123456789');
      expect(numeric.text).toBe('6130123456789');
      // Pure Code 128B for 13 chars is 178 modules; Code 128C lowers it to ~112 modules
      expect(numeric.totalModules).toBeLessThan(130);
    });
  });

  describe('2. ShelfLabel Component Templates', () => {
    it('renders standard thermal 50x30 shelf label with price and barcode', () => {
      render(
        <ShelfLabel
          product={mockProductA}
          template="thermal_50x30"
          storeName="سوبرماركت النجمة"
          includeStoreName={true}
          includeWholesalePrice={true}
        />
      );

      expect(screen.getByText('حليب كانديا 1 لتر')).toBeDefined();
      expect(screen.getByText('130')).toBeDefined();
      expect(screen.getByText('سوبرماركت النجمة')).toBeDefined();
      expect(screen.getByText('جملة: 125 دج')).toBeDefined();
      expect(screen.getByText('6130123456789')).toBeDefined();
    });

    it('renders compact thermal 40x25 label', () => {
      render(<ShelfLabel product={mockProductA} template="thermal_40x25" />);
      expect(screen.getByText('حليب كانديا 1 لتر')).toBeDefined();
      expect(screen.getByText('130')).toBeDefined();
    });

    it('renders large thermal 60x40 label', () => {
      render(
        <ShelfLabel
          product={mockProductB}
          template="thermal_60x40"
          storeName="سوبرماركت النجمة"
          includeWholesalePrice={true}
        />
      );
      expect(screen.getByText('قهوة فاميكو 250 غرام')).toBeDefined();
      expect(screen.getByText('260')).toBeDefined();
      expect(screen.getByText('سعر الجملة:')).toBeDefined();
    });

    it('renders A4 24-label sheet item', () => {
      render(<ShelfLabel product={mockProductA} template="a4_24" />);
      expect(screen.getByText('حليب كانديا 1 لتر')).toBeDefined();
      expect(screen.getByText('130')).toBeDefined();
    });
  });

  describe('3. BarcodeLabelsModal Interactive Flow', () => {
    it('opens modal, searches, selects product and sets copy count', () => {
      const onClose = vi.fn();
      render(<BarcodeLabelsModal isOpen={true} onClose={onClose} />);

      expect(screen.getByText('طباعة ملصقات الرفوف والباركود')).toBeDefined();
      expect(screen.getByText('حليب كانديا 1 لتر')).toBeDefined();
      expect(screen.getByText('قهوة فاميكو 250 غرام')).toBeDefined();

      // Search filter
      const searchInput = screen.getByPlaceholderText('ابحث بالاسم أو الباركود...');
      fireEvent.change(searchInput, { target: { value: 'قهوة' } });
      expect(screen.queryByText('حليب كانديا 1 لتر')).toBeNull();
      expect(screen.getByText('قهوة فاميكو 250 غرام')).toBeDefined();

      // Toggle select
      fireEvent.click(screen.getByText('قهوة فاميكو 250 غرام'));
      expect(screen.getByDisplayValue('1')).toBeDefined();

      // Increment copies
      const plusBtn = screen.getByRole('button', { name: 'زيادة عدد النسخ' });
      expect(plusBtn).toBeDefined();
      fireEvent.click(plusBtn);
      expect(screen.getByDisplayValue('2')).toBeDefined();
    });

    it('triggers window.print when clicking print button with selected items', () => {
      const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
      render(
        <BarcodeLabelsModal
          isOpen={true}
          onClose={vi.fn()}
          initialSelectedProducts={[mockProductA]}
        />
      );

      const printBtn = screen.getByRole('button', { name: /طباعة الملصقات/i });
      expect(printBtn).toBeDefined();
      fireEvent.click(printBtn);

      expect(printSpy).toHaveBeenCalledTimes(1);
      printSpy.mockRestore();
    });

    it('splits A4 label sheets into separate page containers when exceeding page limit', () => {
      // 25 products with a4_24 template should produce 2 pages (24 on page 1, 1 on page 2)
      const mockManyProducts: Product[] = [];
      for (let i = 0; i < 25; i++) {
        mockManyProducts.push({ ...mockProductA, id: 200 + i, name: `منتج ${i + 1}` });
      }
      useStore.setState({ products: mockManyProducts });

      const { container } = render(
        <BarcodeLabelsModal
          isOpen={true}
          onClose={vi.fn()}
          initialSelectedProducts={mockManyProducts}
        />
      );

      // Select A4 (24) template via the template select dropdown
      const templateSelect = container.querySelector('select')!;
      fireEvent.change(templateSelect, { target: { value: 'a4_24' } });

      const a4Pages = container.querySelectorAll('.a4-print-page');
      expect(a4Pages.length).toBe(2);
      expect(a4Pages[0]!.querySelectorAll('.shelf-label').length).toBe(24);
      expect(a4Pages[1]!.querySelectorAll('.shelf-label').length).toBe(1);
    });
  });
});
