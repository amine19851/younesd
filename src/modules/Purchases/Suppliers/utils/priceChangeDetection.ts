import type { Product } from '../../../../shared/types';
import type { PurchaseOrderItem } from '../../../../data/procurementTypes';

export interface PriceChangeItem {
  productId: string | number;
  productName: string;
  barcode: string;
  oldBuyPrice: number;
  newBuyPrice: number;
  buyPriceDelta: number;
  buyPriceDeltaPercent: number;
  currentSellPrice: number;
  oldMarginAmount: number;
  oldMarginPercent: number;
  currentNewMarginAmount: number;
  currentNewMarginPercent: number;
  suggestedSellPrice: number;
  selectedNewSellPrice: number;
  alertLevel: 'danger' | 'warning' | 'opportunity' | 'neutral';
  alertMessage: string;
  applyUpdate: boolean;
}

/**
 * تقريب ذكي لأسعار التجزئة في الجزائر لسهولة تداول الفئات النقدية.
 * المبالغ الصغيرة (< 100 دج) تقرب لأقرب 1 دج أو 5 دج.
 * المبالغ المتوسطة والكبيرة (>= 100 دج) تقرب لأقرب 5 أو 10 دج لتجنب الفكة النادرة.
 */
export function roundToAlgerianRetail(val: number): number {
  if (val <= 0 || !Number.isFinite(val)) return 0;
  if (val < 50) {
    return Math.ceil(val);
  }
  if (val < 200) {
    // لأقرب 5 دج
    return Math.ceil(val / 5) * 5;
  }
  // لأقرب 10 دج
  return Math.ceil(val / 10) * 10;
}

/**
 * حساب سعر البيع المقترح لحماية هامش الربح عند ارتفاع سعر التكلفة.
 */
export function calculateSuggestedSellPrice(
  newBuyPrice: number,
  oldBuyPrice: number,
  currentSellPrice: number
): number {
  if (newBuyPrice <= 0) return currentSellPrice;

  const oldMargin = currentSellPrice - oldBuyPrice;
  const oldMarginPercent = currentSellPrice > 0 ? (oldMargin / currentSellPrice) * 100 : 0;

  // في حال كان الهامش السابق طبيعياً (بين 5% و 80%)
  if (oldMarginPercent >= 5 && oldMarginPercent <= 80) {
    const rawSuggested = newBuyPrice / (1 - oldMarginPercent / 100);
    return roundToAlgerianRetail(rawSuggested);
  }

  // إذا كان الهامش السابق بسيطاً أو ثابتاً
  const rawFlat = newBuyPrice + Math.max(5, oldMargin);
  return roundToAlgerianRetail(rawFlat);
}

/**
 * فحص وكشف المنتجات التي تغير سعر شرائها في أمر أو فاتورة الشراء.
 */
export function detectBuyPriceChanges(
  orderItems: Array<
    Pick<PurchaseOrderItem, 'productName' | 'barcode' | 'qty'> & {
      unitPrice: number;
      productId?: string | number;
    }
  >,
  products: Product[]
): PriceChangeItem[] {
  const changes: PriceChangeItem[] = [];

  for (const item of orderItems) {
    if (!item.unitPrice || item.unitPrice <= 0) continue;

    // البحث عن المنتج المطابق في المخزون
    const existing = products.find(
      (p: Product) =>
        (item.productId && String(p.id) === String(item.productId)) ||
        (item.barcode && (p.barcode === item.barcode || p.wholesaleBarcode === item.barcode)) ||
        p.name.trim().toLowerCase() === item.productName.trim().toLowerCase()
    );

    if (!existing) continue;

    const oldBuy = existing.buyPrice || 0;
    const newBuy = item.unitPrice;

    // لا يعتبر تغيراً إذا كان الفرق أقل من 0.05 دج (أخطاء التقريب البسيطة)
    if (Math.abs(newBuy - oldBuy) < 0.05) continue;

    const buyDelta = newBuy - oldBuy;
    const buyDeltaPct = oldBuy > 0 ? Math.round((buyDelta / oldBuy) * 1000) / 10 : 0;

    const currentSell = existing.sellPrice || 0;
    const oldMarginAmount = currentSell - oldBuy;
    const oldMarginPct =
      currentSell > 0 ? Math.round((oldMarginAmount / currentSell) * 1000) / 10 : 0;

    const currentNewMarginAmount = currentSell - newBuy;
    const currentNewMarginPct =
      currentSell > 0 ? Math.round((currentNewMarginAmount / currentSell) * 1000) / 10 : 0;

    const suggestedSell = calculateSuggestedSellPrice(newBuy, oldBuy, currentSell);

    // تحديد درجة ومستوى التنبيه
    let alertLevel: PriceChangeItem['alertLevel'] = 'neutral';
    let alertMessage = 'تغير طفيف في سعر الشراء';

    if (newBuy >= currentSell) {
      alertLevel = 'danger';
      alertMessage =
        'تحذير حرج: البيع بخسارة! سعر الشراء الجديد تجاوز أو ساوى سعر البيع في الصالة.';
    } else if (currentNewMarginPct < 5) {
      alertLevel = 'danger';
      alertMessage = `تآكل شديد في هامش الربح (${currentNewMarginPct}%)! الربح لا يغطي تكاليف التشغيل.`;
    } else if (buyDelta > 0) {
      alertLevel = 'warning';
      alertMessage = `ارتفاع سعر الشراء بنسبة +${buyDeltaPct}%. انخفض هامش الربح من ${oldMarginPct}% إلى ${currentNewMarginPct}%.`;
    } else if (buyDelta < 0) {
      alertLevel = 'opportunity';
      alertMessage = `انخفاض سعر الشراء بنسبة ${buyDeltaPct}%. فرصة لزيادة هامش الربح أو تخفيض السعر للمنافسة.`;
    }

    changes.push({
      productId: existing.id,
      productName: existing.name,
      barcode: existing.barcode || item.barcode || '',
      oldBuyPrice: oldBuy,
      newBuyPrice: newBuy,
      buyPriceDelta: buyDelta,
      buyPriceDeltaPercent: buyDeltaPct,
      currentSellPrice: currentSell,
      oldMarginAmount,
      oldMarginPercent: oldMarginPct,
      currentNewMarginAmount,
      currentNewMarginPercent: currentNewMarginPct,
      suggestedSellPrice: suggestedSell,
      selectedNewSellPrice: suggestedSell,
      alertLevel,
      alertMessage,
      applyUpdate: true, // محدد تلقائياً للتحديث لحماية التاجر
    });
  }

  return changes;
}
