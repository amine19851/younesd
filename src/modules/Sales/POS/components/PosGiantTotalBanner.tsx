import React from 'react';
import { ScanBarcode, RotateCcw, ArrowLeftRight, CheckCircle2, X } from 'lucide-react';
import type { CartItem } from '../../../../shared/types';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { computeCartPayableSummary, type CartTaxPolicy } from '../../../../core/financial/taxMath';
import { fromCents } from '../../../../core/financial/money';
import type { ExchangeSummary } from '../hooks/useCartLogic';
import type { LastCompletedSaleSummary } from '../hooks/useCheckoutSubmit';

const toInt = (n: number | undefined | null): number => Math.round(n ?? 0);

export interface PosGiantTotalBannerProps {
  cart: CartItem[];
  total: number;
  globalDiscount: number;
  promoDiscountDzd?: number;
  taxPolicy?: CartTaxPolicy | null;
  isReturnMode: boolean;
  lastTouchedItem: CartItem | null;
  lastTouchedPulseKey?: number;
  isExchangeCart?: boolean;
  exchangeSummary?: ExchangeSummary | null;
  pendingMultiplier?: number;
  onClearPendingMultiplier?: () => void;
  lastCompletedSale?: LastCompletedSaleSummary | null;
  onDismissLastCompletedSale?: () => void;
}

function splitFormattedAmount(formatted: string): { intPart: string; decPart: string } {
  const normalized = formatted.trim();
  const match = normalized.match(/^(.*?)([.,]\d{2})$/);
  if (!match) {
    return { intPart: normalized, decPart: '.00' };
  }
  const intPart = match[1] || '0';
  const decPart = match[2] ? match[2].replace(',', '.') : '.00';
  return { intPart, decPart };
}

function resolveAutoFitSizeClass(intPart: string): string {
  const digitsOnly = intPart.replace(/[^\d]/g, '');
  if (digitsOnly.length >= 9) {
    return 'text-[36px] md:text-[44px] lg:text-[50px]';
  }
  if (digitsOnly.length >= 7) {
    return 'text-[42px] md:text-[50px] lg:text-[58px]';
  }
  return 'text-[48px] md:text-[58px] lg:text-[68px]';
}

export const PosGiantTotalBanner: React.FC<PosGiantTotalBannerProps> = React.memo(
  ({
    cart,
    total,
    globalDiscount,
    promoDiscountDzd = 0,
    taxPolicy = null,
    isReturnMode,
    lastTouchedItem,
    lastTouchedPulseKey = 0,
    isExchangeCart = false,
    exchangeSummary = null,
    pendingMultiplier = 1,
    onClearPendingMultiplier,
    lastCompletedSale = null,
    onDismissLastCompletedSale,
  }) => {
    const isEmpty = cart.length === 0;
    const isPureReturnCart = cart.length > 0 && cart.every(it => it.qty < 0);
    const effectiveReturn = !isExchangeCart && (isPureReturnCart || isReturnMode);
    const totalPieces = cart.reduce((s, it) => s + (it.isScale ? 1 : Math.abs(toInt(it.qty))), 0);

    const netSummary = computeCartPayableSummary({
      cart,
      globalDiscount,
      promoDiscountDzd,
      taxPolicy,
      isReturnMode: effectiveReturn,
    });

    const activePromoDzd =
      !effectiveReturn && !isExchangeCart && total > 0
        ? fromCents(netSummary.promoDiscountCents)
        : 0;
    const exclusiveTaxDzd =
      !effectiveReturn && !isExchangeCart && total > 0
        ? fromCents(netSummary.exclusiveAddedTaxCents)
        : 0;
    const hasAdjustments = activePromoDzd > 0 || exclusiveTaxDzd > 0;
    const displayTotalAmount =
      isExchangeCart && exchangeSummary
        ? exchangeSummary.netDiff
        : cart.length > 0 && hasAdjustments
          ? (effectiveReturn || total < 0 ? -1 : 1) * fromCents(netSummary.settledTotalCents)
          : total;

    const exchangeLabel =
      isExchangeCart && exchangeSummary
        ? exchangeSummary.netDiff > 0
          ? 'صافي الاستبدال (قبض)'
          : exchangeSummary.netDiff < 0
            ? 'صافي الاستبدال (رد)'
            : 'استبدال متكافئ'
        : null;

    const formattedAbsTotal = formatDZDPlain(Math.abs(displayTotalAmount));
    const { intPart, decPart } = splitFormattedAmount(formattedAbsTotal);
    const amountSizeClass = resolveAutoFitSizeClass(intPart);

    const lastQtyDisplay = lastTouchedItem
      ? lastTouchedItem.isScale
        ? `${Number(Math.abs(lastTouchedItem.qty).toFixed(3))} كغ`
        : `${Math.abs(toInt(lastTouchedItem.qty))}`
      : '';
    const lastUnitPrice = lastTouchedItem
      ? Math.round((lastTouchedItem.price ?? 0) * 100) / 100
      : 0;
    const lastLineTotal = lastTouchedItem
      ? lastTouchedItem.isScale
        ? Math.round(lastUnitPrice * Math.abs(lastTouchedItem.qty) * 100) / 100
        : Math.round(lastUnitPrice * Math.abs(toInt(lastTouchedItem.qty)) * 100) / 100
      : 0;

    return (
      <div
        data-testid="pos-giant-total-banner"
        data-theme={
          isExchangeCart ? 'exchange-cyan' : effectiveReturn ? 'return-rose' : 'high_contrast_light'
        }
        dir="rtl"
        className={`w-full shrink-0 px-3 sm:px-4 py-2 sm:py-2.5 border-b-2 transition-colors select-none overflow-hidden ${
          isExchangeCart
            ? 'bg-gradient-to-l from-[#07131D] via-[#0B172A] to-[#081A24] border-cyan-500/55 shadow-[inset_0_1px_0_rgba(6,182,212,0.18)]'
            : effectiveReturn
              ? 'bg-gradient-to-l from-[#1A0810] via-[#1C0B14] to-[#12070C] border-rose-500/60 shadow-[inset_0_1px_0_rgba(244,63,94,0.18)]'
              : 'bg-white dark:bg-slate-900 border-[#4f46e5] shadow-[0_2px_10px_rgba(79,70,229,0.06)] dark:shadow-[inset_0_1px_0_rgba(99,102,241,0.16)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 sm:gap-4 min-h-[68px] sm:min-h-[72px]">
          {/* Right side (RTL): Label, item stats, adjustment pills, and Last Touched Item */}
          <div className="flex flex-col justify-between gap-1.5 min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-black tracking-wide whitespace-nowrap ${
                  isExchangeCart
                    ? 'text-cyan-300'
                    : effectiveReturn
                      ? 'text-rose-300'
                      : 'text-[#4f46e5] dark:text-indigo-400'
                }`}
              >
                {isExchangeCart ? (
                  <ArrowLeftRight size={13} className="text-cyan-400 shrink-0" />
                ) : effectiveReturn ? (
                  <RotateCcw size={13} className="text-rose-400 shrink-0" />
                ) : (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isEmpty ? 'bg-[#4f46e5]/40' : 'bg-[#4f46e5] animate-pulse'
                    }`}
                  />
                )}
                <span>
                  {exchangeLabel ?? (effectiveReturn ? 'المبلغ المسترجع' : 'المجموع الكلي')}
                </span>
              </span>

              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap font-sans tabular-nums border ${
                  isExchangeCart || effectiveReturn
                    ? 'text-slate-300/90 bg-white/5 border-white/10'
                    : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-white/10 border-zinc-200 dark:border-white/15'
                }`}
              >
                {cart.length} أصناف · {totalPieces} قطعة
              </span>

              {pendingMultiplier > 1 && (
                <span
                  data-testid="pending-multiplier-badge"
                  className="inline-flex items-center gap-1 text-[11px] font-black font-sans tabular-nums px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 shadow-xs whitespace-nowrap"
                >
                  <span>المسحة القادمة: ×{pendingMultiplier}</span>
                  {onClearPendingMultiplier && (
                    <button
                      type="button"
                      onClick={onClearPendingMultiplier}
                      aria-label="إلغاء مضاعف الكمية"
                      className="hover:bg-black/15 rounded-full p-0.5 transition-colors"
                    >
                      <X size={11} />
                    </button>
                  )}
                </span>
              )}

              {isExchangeCart && exchangeSummary && (
                <>
                  <span className="text-[10px] text-rose-300 font-sans tabular-nums font-black bg-rose-400/15 px-1.5 py-0.5 rounded border border-rose-400/30 whitespace-nowrap">
                    مرتجع: -{formatDZDPlain(exchangeSummary.returnTotal)}
                  </span>
                  <span className="text-[10px] text-emerald-300 font-sans tabular-nums font-black bg-emerald-400/15 px-1.5 py-0.5 rounded border border-emerald-400/30 whitespace-nowrap">
                    بديل: +{formatDZDPlain(exchangeSummary.saleTotal)}
                  </span>
                </>
              )}

              {globalDiscount > 0 && (
                <span
                  data-testid="giant-total-discount-pill"
                  className={`text-[10px] font-sans tabular-nums font-black px-1.5 py-0.5 rounded border whitespace-nowrap ${
                    isExchangeCart || effectiveReturn
                      ? 'text-amber-300 bg-amber-400/15 border-amber-400/30'
                      : 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-400/15 border-amber-200 dark:border-amber-400/30'
                  }`}
                >
                  خصم: -{formatDZDPlain(globalDiscount)}
                </span>
              )}
              {activePromoDzd > 0 && (
                <span
                  data-testid="giant-total-promo-pill"
                  className={`text-[10px] font-sans tabular-nums font-black px-1.5 py-0.5 rounded border whitespace-nowrap ${
                    isExchangeCart || effectiveReturn
                      ? 'text-sky-300 bg-sky-400/15 border-sky-400/30'
                      : 'text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-400/15 border-sky-200 dark:border-sky-400/30'
                  }`}
                >
                  عروض: -{formatDZDPlain(activePromoDzd)}
                </span>
              )}
              {exclusiveTaxDzd > 0 && (
                <span
                  data-testid="giant-total-tax-pill"
                  className={`text-[10px] font-sans tabular-nums font-black px-1.5 py-0.5 rounded border whitespace-nowrap ${
                    isExchangeCart || effectiveReturn
                      ? 'text-indigo-300 bg-indigo-400/15 border-indigo-400/30'
                      : 'text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-400/15 border-indigo-200 dark:border-indigo-400/30'
                  }`}
                >
                  +TVA: {formatDZDPlain(exclusiveTaxDzd)}
                </span>
              )}
            </div>

            {/* Last Touched Item or Calm Ready State */}
            {!isEmpty && lastTouchedItem ? (
              <div
                key={lastTouchedPulseKey}
                data-testid="pos-giant-last-item"
                className={`flex items-center gap-2 min-w-0 border rounded-lg px-2.5 py-1 max-w-full ${
                  isExchangeCart || effectiveReturn
                    ? 'bg-white/[0.05] border-white/10'
                    : 'bg-[#fafafa] dark:bg-white/[0.05] border-zinc-200 dark:border-white/10'
                }`}
              >
                <span
                  className={`text-[10px] font-black border px-1.5 py-0.2 rounded shrink-0 ${
                    isExchangeCart || effectiveReturn
                      ? 'text-cyan-300 bg-cyan-500/15 border-cyan-500/25'
                      : 'text-[#4f46e5] dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/30'
                  }`}
                >
                  آخر صنف
                </span>
                <span
                  className={`text-xs sm:text-[13px] font-extrabold truncate ${
                    isExchangeCart || effectiveReturn
                      ? 'text-white'
                      : 'text-slate-900 dark:text-white'
                  }`}
                  title={lastTouchedItem.name}
                >
                  {lastTouchedItem.name}
                </span>
                <span
                  className={`text-[11px] font-sans tabular-nums font-bold whitespace-nowrap shrink-0 mr-auto ${
                    isExchangeCart || effectiveReturn
                      ? 'text-slate-300'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                  dir="ltr"
                >
                  {lastQtyDisplay} × {formatDZDPlain(lastUnitPrice)} ={' '}
                  <strong
                    className={
                      isExchangeCart || effectiveReturn
                        ? 'text-cyan-300'
                        : 'text-[#4f46e5] dark:text-indigo-300'
                    }
                  >
                    {formatDZDPlain(lastLineTotal)}
                  </strong>
                </span>
              </div>
            ) : isEmpty && lastCompletedSale ? (
              <div
                data-testid="last-completed-sale-banner"
                className={`flex items-center gap-2 min-w-0 border rounded-lg px-2.5 py-1 max-w-full ${
                  isExchangeCart || effectiveReturn
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                    : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
                }`}
              >
                <CheckCircle2
                  size={14}
                  className="text-emerald-600 dark:text-emerald-400 shrink-0"
                />
                <span className="text-[11px] font-black shrink-0">
                  {lastCompletedSale.documentType === 'exchange'
                    ? 'آخر استبدال'
                    : lastCompletedSale.documentType === 'return'
                      ? 'آخر إرجاع'
                      : 'آخر فاتورة'}
                </span>
                <span className="text-xs font-sans tabular-nums font-bold truncate" dir="ltr">
                  {formatDZDPlain(lastCompletedSale.totalDzd)} دج
                  {lastCompletedSale.paidDzd > 0
                    ? ` · المدفوع: ${formatDZDPlain(lastCompletedSale.paidDzd)}`
                    : ''}
                </span>
                {lastCompletedSale.changeDueDzd > 0 && (
                  <span
                    data-testid="last-completed-sale-change"
                    className="text-xs font-sans tabular-nums font-black px-2 py-0.5 rounded-md bg-emerald-600 text-white shadow-2xs whitespace-nowrap shrink-0 mr-auto"
                    dir="ltr"
                  >
                    الصرف: {formatDZDPlain(lastCompletedSale.changeDueDzd)} دج
                  </span>
                )}
                {onDismissLastCompletedSale && (
                  <button
                    type="button"
                    onClick={onDismissLastCompletedSale}
                    aria-label="إخفاء ملخص آخر فاتورة"
                    className="p-0.5 rounded hover:bg-emerald-200/60 dark:hover:bg-emerald-800/60 text-emerald-700 dark:text-emerald-300 shrink-0"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            ) : (
              <div
                data-testid="pos-giant-empty-hint"
                className={`flex items-center gap-1.5 text-[11px] font-bold min-w-0 ${
                  isExchangeCart || effectiveReturn
                    ? 'text-slate-300'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <ScanBarcode
                  size={14}
                  className={`shrink-0 ${
                    isExchangeCart
                      ? 'text-cyan-400'
                      : effectiveReturn
                        ? 'text-rose-400'
                        : 'text-[#4f46e5] dark:text-indigo-400'
                  }`}
                />
                <span className="truncate">
                  امسح الباركود للبدء فوراً — أو اضغط{' '}
                  <kbd
                    className={`font-mono text-[10px] px-1 py-0.2 rounded border ${
                      isExchangeCart || effectiveReturn
                        ? 'bg-white/10 text-slate-200 border-white/15'
                        : 'bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-200 border-zinc-200 dark:border-white/15'
                    }`}
                  >
                    /
                  </kbd>{' '}
                  للبحث
                </span>
              </div>
            )}
          </div>

          {/* Left side (RTL): Giant High-Contrast Total */}
          <div className="shrink-0 flex items-baseline gap-1.5 text-left pl-1" dir="ltr">
            <div
              data-testid="pos-giant-total-amount"
              className={`font-sans tabular-nums font-black tracking-tight leading-[0.95] whitespace-nowrap transition-all ${amountSizeClass} ${
                isExchangeCart
                  ? displayTotalAmount < 0
                    ? 'text-rose-400 drop-shadow-[0_0_22px_rgba(244,63,94,0.38)]'
                    : 'text-cyan-400 drop-shadow-[0_0_24px_rgba(34,211,238,0.42)]'
                  : effectiveReturn
                    ? 'text-rose-400 drop-shadow-[0_0_22px_rgba(244,63,94,0.38)]'
                    : isEmpty
                      ? 'text-[#4f46e5]/45 dark:text-indigo-400/55'
                      : 'text-[#4f46e5] dark:text-indigo-400'
              }`}
            >
              <span>{intPart}</span>
              <span
                data-testid="pos-giant-total-decimals"
                className="text-[0.54em] font-bold opacity-55"
              >
                {decPart}
              </span>
            </div>
            <span
              className={`text-sm sm:text-base font-black self-end pb-1 whitespace-nowrap ${
                isExchangeCart
                  ? 'text-cyan-300/80'
                  : effectiveReturn
                    ? 'text-rose-300/75'
                    : 'text-slate-500 dark:text-indigo-300/75'
              }`}
              dir="rtl"
            >
              د.ج
            </span>
          </div>
        </div>
      </div>
    );
  }
);

PosGiantTotalBanner.displayName = 'PosGiantTotalBanner';

export default PosGiantTotalBanner;
