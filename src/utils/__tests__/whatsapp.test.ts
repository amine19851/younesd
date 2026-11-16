import { describe, it, expect } from 'vitest';
import {
  generateReceiptLink,
  generateDebtReminderLink,
  generateSupplierWhatsAppLink,
} from '../whatsapp';
import type { CartItem, Customer } from '../../shared/types';

describe('src/utils/whatsapp.ts', () => {
  const sampleCart: CartItem[] = [
    {
      cartItemId: 'ci-1',
      id: 1,
      name: 'قهوة أروما',
      barcode: '123',
      category: 'بقالة',
      shopStock: 10,
      warehouseStock: 0,
      minStock: 2,
      buyPrice: 150,
      sellPrice: 200,
      qty: 2,
      price: 200,
    },
    {
      cartItemId: 'ci-2',
      id: 2,
      name: 'موز',
      barcode: '991',
      category: 'فواكه',
      shopStock: 10,
      warehouseStock: 0,
      minStock: 2,
      buyPrice: 200,
      sellPrice: 300,
      qty: 1.5,
      price: 300,
      isScale: true,
    },
  ];

  it('generateReceiptLink formats Algerian phone and includes customer debt and discount', () => {
    const customer = {
      id: 1,
      name: 'أحمد',
      phone: '0550 11 22 33',
      debt: 500,
      currentDebtCents: 50000,
      creditBalance: 0,
      loyaltyPoints: 0,
      lifetimeValue: 1000,
      creditLimit: 5000,
      balance: -500,
    } as Customer;

    const url = generateReceiptLink(sampleCart, 800, 50, 'DOC-100', customer);
    expect(url.startsWith('https://wa.me/213550112233?text=')).toBe(true);
    const decoded = decodeURIComponent(url.split('?text=')[1] || '');
    expect(decoded).toContain('DOC-100');
    expect(decoded).toContain('1.500');
    expect(decoded).toContain('أحمد');
    expect(decoded).toContain('إجمالي الديون المستحقة');
  });

  it('generateReceiptLink handles walk-in customer without phone and credit balance', () => {
    const walkInUrl = generateReceiptLink(sampleCart, 850, 0, 'DOC-101', null);
    expect(walkInUrl.startsWith('https://wa.me/?text=')).toBe(true);

    const creditCustomer = {
      id: 2,
      name: 'سعيد',
      debt: -200,
      creditBalance: 200,
      loyaltyPoints: 0,
      lifetimeValue: 0,
      creditLimit: 0,
      balance: 200,
    } as Customer;
    const creditUrl = generateReceiptLink(sampleCart, 850, 0, 'DOC-102', creditCustomer);
    const decoded = decodeURIComponent(creditUrl.split('?text=')[1] || '');
    expect(decoded).toContain('رصيد دائن لك');
  });

  it('generateDebtReminderLink generates reminder with store name and Algerian phone', () => {
    const customer = {
      id: 3,
      name: 'كريم',
      phone: '0661223344',
      debt: 1200,
      creditBalance: 0,
      loyaltyPoints: 0,
      lifetimeValue: 0,
      creditLimit: 0,
      balance: -1200,
    } as Customer;

    const url = generateDebtReminderLink(customer, 'متجر الأمل');
    expect(url.startsWith('https://wa.me/213661223344?text=')).toBe(true);
    const decoded = decodeURIComponent(url.split('?text=')[1] || '');
    expect(decoded).toContain('متجر الأمل');
    expect(decoded).toContain('كريم');

    const noPhoneUrl = generateDebtReminderLink({ ...customer, phone: undefined });
    expect(noPhoneUrl.startsWith('https://wa.me/?text=')).toBe(true);
  });

  it('generateSupplierWhatsAppLink formats supplier link with custom or default text', () => {
    const url = generateSupplierWhatsAppLink(
      { name: 'مورد الأطلس', company: 'الأطلس', phone: '0770998877' },
      'طلبية جديدة'
    );
    expect(url.startsWith('https://wa.me/213770998877?text=')).toBe(true);
    expect(decodeURIComponent(url.split('?text=')[1] || '')).toBe('طلبية جديدة');

    const defaultUrl = generateSupplierWhatsAppLink({ name: 'مورد بدون هاتف' });
    expect(defaultUrl.startsWith('https://wa.me/?text=')).toBe(true);
  });
});
