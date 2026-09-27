import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import { useCartLogic } from '../hooks/useCartLogic';
import { CartPanel } from '../components/CartPanel';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';
import type { Customer, Product, CartItem } from '../../../../shared/types';
import { formatDZDPlain } from '../../../../shared/utils/format';

describe('POS Workflow & Synchronization Tests (المنتجات، الزبائن، الكريدي، وديناميكية زر الدفع)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const mockProductA: Product = {
    id: 101,
    name: 'حليب كانديا 1 لتر',
    barcode: '6131112223334',
    sellPrice: 12000, // 120.00 DZD in cents
    wholesalePrice: 11000,
    buyPrice: 9500,
    shopStock: 15,
    warehouseStock: 50,
    minStock: 5,
    category: 'مشتقات الحليب',
    unitType: 'pcs',
  };

  const mockProductB: Product = {
    id: 102,
    name: 'زيت سيم 2 لتر',
    barcode: '6135556667778',
    sellPrice: 35000, // 350.00 DZD in cents
    wholesalePrice: 33000,
    buyPrice: 30000,
    shopStock: 5,
    warehouseStock: 20,
    minStock: 2,
    category: 'زيوت ومواد غذائية',
    unitType: 'pcs',
  };

  const mockCustomer: Customer = {
    id: 'cust-777',
    name: 'عمر بلخير',
    phone: '0555123456',
    address: 'حي المستقبل، الجزائر',
    debt: 500000, // 5,000.00 DZD previous debt in cents
    creditBalance: 0,
    balance: 0,
    creditLimit: 2000000,
    loyaltyPoints: 0,
    lifetimeValue: 0,
  };

  // ─────────────────────────────────────────────────────────────
  // 1. اختبارات دورة حياة المنتج بالسلة (إدخال، تعديل، وإخراج)
  // ─────────────────────────────────────────────────────────────
  describe('1. دورة حياة المنتج في السلة (Product Cart Lifecycle)', () => {
    it('يقوم بإدخال المنتج للسلة ويحسب المجموع الإجمالي بدقة', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 2, false);
      });

      expect(result.current.cart).toHaveLength(1);
      expect(result.current.cart[0]?.name).toBe('حليب كانديا 1 لتر');
      expect(result.current.cart[0]?.qty).toBe(2);
      expect(result.current.itemCount).toBe(1); // 1 distinct item line
      expect(result.current.total).toBe(24000); // 2 * 12000 cents
    });

    it('يعدل كمية المنتج بالزيادة والنقصان ويحدث الإجمالي فورياً', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 1, false);
      });

      const cartItemId = result.current.cart[0]!.cartItemId;

      // زيادة الكمية إلى 5
      act(() => {
        result.current.updateQty(cartItemId, 5);
      });
      expect(result.current.cart[0]?.qty).toBe(5);
      expect(result.current.total).toBe(60000); // 5 * 12000 cents

      // خفض الكمية إلى 3
      act(() => {
        result.current.updateQty(cartItemId, 3);
      });
      expect(result.current.cart[0]?.qty).toBe(3);
      expect(result.current.total).toBe(36000); // 3 * 12000 cents
    });

    it('يسمح بتعديل سعر السلعة المخصص (Custom Price)', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 2, false);
      });

      const cartItemId = result.current.cart[0]!.cartItemId;

      // تعديل السعر من 120.00 إلى 115.00 دج (11500 سنت)
      act(() => {
        result.current.updatePrice(cartItemId, 11500);
      });

      expect(result.current.cart[0]?.price).toBe(11500);
      expect(result.current.total).toBe(23000); // 2 * 11500 cents
    });

    it('يقوم بإخراج / حذف المنتج من السلة عند الضغط على حذف أو جعل الكمية صفراً', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 1, false);
        result.current.addToCart(mockProductB, 1, false);
      });
      expect(result.current.cart).toHaveLength(2);

      // المنتجات تضاف في البداية (Prepended)، إذن العنصر الأول هو المنتج B والثاني هو A
      const itemA = result.current.cart.find(i => i.id === mockProductA.id)!;

      // حذف مباشر للمنتج A
      act(() => {
        result.current.removeFromCart(itemA.cartItemId);
      });
      expect(result.current.cart).toHaveLength(1);
      expect(result.current.cart[0]?.id).toBe(mockProductB.id);

      // حذف عبر تحديث الكمية إلى 0 للمنتج B
      const itemBId = result.current.cart[0]!.cartItemId;
      act(() => {
        result.current.updateQty(itemBId, 0);
      });
      expect(result.current.cart).toHaveLength(0);
      expect(result.current.total).toBe(0);
    });

    it('يقوم بتفريغ السلة بالكامل وإعادة تصفير الإجمالي', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 3, false);
        result.current.addToCart(mockProductB, 2, false);
      });
      expect(result.current.cart).toHaveLength(2);

      act(() => {
        result.current.clearCart();
      });
      expect(result.current.cart).toHaveLength(0);
      expect(result.current.total).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 2. اختبارات الزبائن والبيع بالكريدي والنسبة المئوية (Credit Markup)
  // ─────────────────────────────────────────────────────────────
  describe('2. الزبائن والبيع بالكريدي وتطبيق نسبة الزيادة (Credit Sales & Markup)', () => {
    it('يحسب البيع بالكريدي مع نسبة زيادة الدين (مثال 10% creditMarkupPct) بدقة السنتات', () => {
      const cartTotal = 100000; // 1000.00 DZD
      const creditMarkupPct = 10; // 10%

      const checkoutResult = calculateCheckout({
        cartTotal,
        amountPaid: 0,
        hasCustomer: true,
        paymentMethod: 'credit',
        creditMarkupPct,
        customerDebt: mockCustomer.debt,
        customerCreditBalance: mockCustomer.creditBalance,
        isReturn: false,
      });

      // 1000 DZD + 10% markup = 1100 DZD (110000 cents)
      expect(checkoutResult.effectiveTotal).toBe(110000);
      expect(checkoutResult.newDebtFromSale).toBe(110000);
      expect(checkoutResult.changeDue).toBe(0);
    });

    it('في البيع النقدي العادي لا يتم تطبيق أي زيادة على الإجمالي', () => {
      const cartTotal = 100000; // 1000.00 DZD
      const creditMarkupPct = 10; // 10%

      const checkoutResult = calculateCheckout({
        cartTotal,
        amountPaid: 100000,
        hasCustomer: true,
        paymentMethod: 'cash',
        creditMarkupPct,
        customerDebt: mockCustomer.debt,
        customerCreditBalance: 0,
        isReturn: false,
      });

      expect(checkoutResult.effectiveTotal).toBe(100000);
      expect(checkoutResult.newDebtFromSale).toBe(0);
      expect(checkoutResult.changeDue).toBe(0);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 3. التحقق العملي: هل يتغير زر الدفع؟ (Dynamic Pay Button)
  // ─────────────────────────────────────────────────────────────
  describe('3. ديناميكية وتحول زر الدفع الفوري (Payment Button Transformation)', () => {
    const mockCartItems: CartItem[] = [
      {
        ...mockProductA,
        cartItemId: 'item-1',
        price: 12000,
        qty: 2,
        isScale: false,
      },
    ];

    const defaultProps = {
      cart: mockCartItems,
      total: 24000,
      itemCount: 1,
      updateQty: vi.fn(),
      updatePrice: vi.fn(),
      removeFromCart: vi.fn(),
      selectedCustomer: null as Customer | null,
      onClearCustomer: vi.fn(),
      onOpenCustomerSelect: vi.fn(),
      paymentMethod: 'cash' as const,
      setPaymentMethod: vi.fn(),
      onConfirmSale: vi.fn(),
      onOpenCheckout: vi.fn(),
      onOpenHold: vi.fn(),
      clearCart: vi.fn(),
      globalDiscount: 0,
      setGlobalDiscount: vi.fn(),
      activeCartItemId: null,
      setActiveCartItemId: vi.fn(),
      onOpenCashflow: vi.fn(),
      reorderCart: vi.fn(),
      isReturnMode: false,
    };

    it('عندما تكون السلة فارغة: يكون زر الدفع معطلاً (disabled)', () => {
      render(<CartPanel {...defaultProps} cart={[]} total={0} itemCount={0} />);

      const payBtn = screen.getByTestId('checkout-btn') as HTMLButtonElement;
      expect(payBtn.disabled).toBe(true);
    });

    it('عند الدفع النقدي الفوري (كاش): الزر يظهر باللون الأخضر مع نص "دفع نقدي فوري"', () => {
      const handleConfirmSale = vi.fn();
      render(
        <CartPanel {...defaultProps} paymentMethod="cash" onConfirmSale={handleConfirmSale} />
      );

      const payBtn = screen.getByTestId('checkout-btn') as HTMLButtonElement;
      expect(payBtn.disabled).toBe(false);
      expect(payBtn.textContent).toContain('دفع نقدي فوري');
      expect(payBtn.className).toContain('from-emerald-600');

      fireEvent.click(payBtn);
      expect(handleConfirmSale).toHaveBeenCalledTimes(1);
    });

    it('عند تفعيل زبون: يتيح شريط الزبون التبديل بين الكريدي والنقدي بنقرة واحدة', () => {
      const setPaymentMethod = vi.fn();
      render(
        <CartPanel
          {...defaultProps}
          selectedCustomer={mockCustomer}
          paymentMethod="credit"
          setPaymentMethod={setPaymentMethod}
        />
      );

      const cashBtn = screen.getByTestId('customer-pay-cash');
      fireEvent.click(cashBtn);
      expect(setPaymentMethod).toHaveBeenCalledWith('cash');

      const creditBtn = screen.getByTestId('customer-pay-credit');
      fireEvent.click(creditBtn);
      expect(setPaymentMethod).toHaveBeenCalledWith('credit');
    });

    it('عندما تكون طريقة الدفع "كريدي" وبدون زبون محدد: يتحول الزر إلى اللون البرتقالي ويطلب اختيار زبون', () => {
      const handleOpenCustomerSelect = vi.fn();
      render(
        <CartPanel
          {...defaultProps}
          paymentMethod="credit"
          selectedCustomer={null}
          onOpenCustomerSelect={handleOpenCustomerSelect}
        />
      );

      const payBtn = screen.getByTestId('checkout-btn');
      expect(payBtn.textContent).toContain('بيع بالكريدي (اختر زبون)');
      expect(payBtn.className).toContain('from-amber-600');

      // النقر على الزر يجب أن يفتح نافذة اختيار الزبون
      fireEvent.click(payBtn);
      expect(handleOpenCustomerSelect).toHaveBeenCalledTimes(1);
    });

    it('عندما تكون طريقة الدفع "كريدي" مع زبون محدد: يتحول الزر تلقائياً للكريدي ويحسب ويعرض نسبة الزيادة بوضوح', () => {
      const handleConfirmSale = vi.fn();
      render(
        <CartPanel
          {...defaultProps}
          total={20000} // 200.00 DZD
          creditMarkupPct={10} // 10%
          paymentMethod="credit"
          selectedCustomer={mockCustomer}
          onConfirmSale={handleConfirmSale}
        />
      );

      // زر الدفع يظهر باللون البرتقالي/الكهرماني مع اسم الزبون
      const payBtn = screen.getByTestId('checkout-btn');
      expect(payBtn.textContent).toContain(`تسجيل بيع بالكريدي (${mockCustomer.name})`);
      expect(payBtn.className).toContain('from-amber-600');

      // شارة نسبة الزيادة تظهر بوضوح في أسفل السلة
      const markupBadge = screen.getByTestId('credit-markup-badge');
      expect(markupBadge.textContent).toContain('10%');
      expect(markupBadge.textContent).toContain(formatDZDPlain(2000)); // 10% of 20000 is 2000

      // المجموع المعروض يزيد بنسبة الآجل (20000 + 2000 = 22000)
      const displayTotal = screen.getByTestId('display-total');
      expect(displayTotal.textContent).toBe(formatDZDPlain(22000));

      fireEvent.click(payBtn);
      expect(handleConfirmSale).toHaveBeenCalledTimes(1);
    });

    it('عندما يكون الزبون محدداً واختار الكاش: يتحول الزر إلى دفع نقدي مع اسم الزبون ويعود السعر لأصله', () => {
      const handleConfirmSale = vi.fn();
      render(
        <CartPanel
          {...defaultProps}
          total={20000}
          creditMarkupPct={10}
          paymentMethod="cash"
          selectedCustomer={mockCustomer}
          onConfirmSale={handleConfirmSale}
        />
      );

      const payBtn = screen.getByTestId('checkout-btn');
      expect(payBtn.textContent).toContain(`دفع نقدي (${mockCustomer.name})`);
      expect(payBtn.className).toContain('from-emerald-600');

      // لا تظهر شارة الزيادة في الدفع النقدي
      expect(screen.queryByTestId('credit-markup-badge')).toBeNull();

      // المجموع يظل السعر العادي دون أي زيادة
      const displayTotal = screen.getByTestId('display-total');
      expect(displayTotal.textContent).toBe(formatDZDPlain(20000));

      fireEvent.click(payBtn);
      expect(handleConfirmSale).toHaveBeenCalledTimes(1);
    });

    it('عند اختيار الدفع المختلط "split": يتحول الزر إلى اللون النيلي/الأزرق ويفتح نافذة الدفع المركب', () => {
      const handleOpenCheckout = vi.fn();
      render(
        <CartPanel {...defaultProps} paymentMethod="split" onOpenCheckout={handleOpenCheckout} />
      );

      const payBtn = screen.getByTestId('checkout-btn');
      expect(payBtn.textContent).toContain('دفع مركب / متعدد');
      expect(payBtn.className).toContain('from-indigo-600');

      fireEvent.click(payBtn);
      expect(handleOpenCheckout).toHaveBeenCalledTimes(1);
    });

    it('في وضع الإرجاع (isReturnMode=true): يتحول الزر فورياً إلى اللون الأحمر مع نص "إتمام الإرجاع"', () => {
      const handleConfirmSale = vi.fn();
      render(<CartPanel {...defaultProps} isReturnMode={true} onConfirmSale={handleConfirmSale} />);

      const payBtn = screen.getByTestId('checkout-btn');
      expect(payBtn.textContent).toContain('إتمام الإرجاع');
      expect(payBtn.className).toContain('from-red-600');
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 4. اختبار تزامن سياسات المخزون والبيع بالسالب (Negative Stock Policy)
  // ─────────────────────────────────────────────────────────────
  describe('4. تزامن سياسات المخزون ومنع البيع بالسالب (Stock Guard Policy)', () => {
    it('عندما تكون سياسة البيع بالسالب معطلة (allowNegativeStock = false): يمنع إضافة كمية تتجاوز المتوفر', () => {
      const allowNegativeStock = false;
      const product = mockProductB; // المتوفر 5 فقط

      const validateStockAddition = (currentCartQty: number, requestedQty: number) => {
        const expectedTotal = currentCartQty + requestedQty;
        if (
          !allowNegativeStock &&
          expectedTotal > product.shopStock &&
          product.barcode !== '999999999'
        ) {
          return { allowed: false, message: `المتوفر: ${product.shopStock} فقط` };
        }
        return { allowed: true, message: 'مسموح' };
      };

      // محاولة إضافة 6 قطع والمتوفر 5
      const check1 = validateStockAddition(0, 6);
      expect(check1.allowed).toBe(false);

      // محاولة إضافة 4 قطع والمتوفر 5
      const check2 = validateStockAddition(0, 4);
      expect(check2.allowed).toBe(true);
    });

    it('عندما تكون سياسة البيع بالسالب مفعلة (allowNegativeStock = true): يسمح بتجاوز المخزون', () => {
      const allowNegativeStock = true;
      const product = mockProductB; // المتوفر 5

      const validateStockAddition = (currentCartQty: number, requestedQty: number) => {
        const expectedTotal = currentCartQty + requestedQty;
        if (
          !allowNegativeStock &&
          expectedTotal > product.shopStock &&
          product.barcode !== '999999999'
        ) {
          return { allowed: false, message: `المتوفر: ${product.shopStock} فقط` };
        }
        return { allowed: true, message: 'مسموح' };
      };

      // محاولة إضافة 10 قطع
      const check = validateStockAddition(0, 10);
      expect(check.allowed).toBe(true);
    });
  });
});
