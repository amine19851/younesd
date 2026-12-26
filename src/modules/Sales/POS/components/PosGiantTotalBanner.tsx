import React from 'react';
import { ScanBarcode, RotateCcw, ArrowLeftRight } from 'lucide-react';
import type { CartItem } from '../../../../shared/types';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { computeCartPayableSummary, type CartTaxPolicy } from '../../../../core/financial/taxMath';
import { fromCents } from '../../../../core/financial/money';
import type { ExchangeSummary } from '../hooks/useCartLogic';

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
  }) => {
    const isEmpty = cart.length === 0;
    const totalPieces = cart.reduce((s, it) => s + (it.isScale ? 1 : Math.abs(toInt(it.qty))), 0);

    const netSummary = computeCartPayableSummary({
      cart,
      globalDiscount,
      promoDiscountDzd,
      taxPolicy,
      isReturnMode,
    });

    const activePromoDzd =
      !isReturnMode && !isExchangeCart && total > 0 ? fromCents(netSummary.promoDiscountCents) : 0;
    const exclusiveTaxDzd =
      !isReturnMode && !isExchangeCart && total > 0
        ? fromCents(netSummary.exclusiveAddedTaxCents)
        : 0;
    const hasAdjustments = activePromoDzd > 0 || exclusiveTaxDzd > 0;
    const displayTotalAmount =
      isExchangeCart && exchangeSummary
        ? exchangeSummary.netDiff
        : cart.length > 0 && hasAdjustments
          ? (isReturnMode || total < 0 ? -1 : 1) * fromCents(netSummary.settledTotalCents)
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
          isExchangeCart ? 'exchange-cyan' : isReturnMode ? 'return-rose' : 'obsidian-emerald'
        }
        dir="rtl"
        className={`w-full shrink-0 px-3 sm:px-4 py-2 sm:py-2.5 border-b-2 transition-colors select-none overflow-hidden ${
          isExchangeCart
            ? 'bg-gradient-to-l from-[#07131D] via-[#0B172A] to-[#081A24] border-cyan-500/55 shadow-[inset_0_1px_0_rgba(6,182,212,0.18)]'
            : isReturnMode
              ? 'bg-gradient-to-l from-[#1A0810] via-[#1C0B14] to-[#12070C] border-rose-500/60 shadow-[inset_0_1px_0_rgba(244,63,94,0.18)]'
              : 'bg-gradient-to-l from-[#070B14] via-[#0B1220] to-[#081A17] border-emerald-500/45 shadow-[inset_0_1px_0_rgba(16,185,129,0.14)]'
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
                    : isReturnMode
                      ? 'text-rose-300'
                      : 'text-emerald-300'
                }`}
              >
                {isExchangeCart ? (
                  <ArrowLeftRight size={13} className="text-cyan-400 shrink-0" />
                ) : isReturnMode ? (
                  <RotateCcw size={13} className="text-rose-400 shrink-0" />
                ) : (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isEmpty ? 'bg-emerald-500/50' : 'bg-emerald-400 animate-pulse'
                    }`}
                  />
                )}
                <span>{exchangeLabel ?? (isReturnMode ? 'المبلغ المسترجع' : 'المجموع الكلي')}</span>
              </span>

              <span className="text-[11px] font-bold text-slate-300/90 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full whitespace-nowrap font-mono tabular-nums">
                {cart.length} أصناف · {totalPieces} قطعة
              </span>

              {isExchangeCart && exchangeSummary && (
                <>
                  <span className="text-[10px] text-rose-300 font-mono font-black bg-rose-400/15 px-1.5 py-0.5 rounded border border-rose-400/30 whitespace-nowrap">
                    مرتجع: -{formatDZDPlain(exchangeSummary.returnTotal)}
                  </span>
                  <span className="text-[10px] text-emerald-300 font-mono font-black bg-emerald-400/15 px-1.5 py-0.5 rounded border border-emerald-400/30 whitespace-nowrap">
                    بديل: +{formatDZDPlain(exchangeSummary.saleTotal)}
                  </span>
                </>
              )}

              {globalDiscount > 0 && (
                <span
                  data-testid="giant-total-discount-pill"
                  className="text-[10px] text-amber-300 font-mono font-black bg-amber-400/15 px-1.5 py-0.5 rounded border border-amber-400/30 whitespace-nowrap"
                >
                  خصم: -{formatDZDPlain(globalDiscount)}
                </span>
              )}
              {activePromoDzd > 0 && (
                <span
                  data-testid="giant-total-promo-pill"
                  className="text-[10px] text-sky-300 font-mono font-black bg-sky-400/15 px-1.5 py-0.5 rounded border border-sky-400/30 whitespace-nowrap"
                >
                  عروض: -{formatDZDPlain(activePromoDzd)}
                </span>
              )}
              {exclusiveTaxDzd > 0 && (
                <span
                  data-testid="giant-total-tax-pill"
                  className="text-[10px] text-indigo-300 font-mono font-black bg-indigo-400/15 px-1.5 py-0.5 rounded border border-indigo-400/30 whitespace-nowrap"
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
                className="flex items-center gap-2 min-w-0 bg-white/[0.05] border border-white/10 rounded-lg px-2.5 py-1 max-w-full"
              >
                <span className="text-[10px] font-black text-emerald-400/90 bg-emerald-500/15 border border-emerald-500/25 px-1.5 py-0.2 rounded shrink-0">
                  آخر صنف
                </span>
                <span
                  className="text-xs sm:text-[13px] font-extrabold text-white truncate"
                  title={lastTouchedItem.name}
                >
                  {lastTouchedItem.name}
                </span>
                <span
                  className="text-[11px] font-mono tabular-nums font-bold text-slate-300 whitespace-nowrap shrink-0 mr-auto"
                  dir="ltr"
                >
                  {lastQtyDisplay} × {formatDZDPlain(lastUnitPrice)} ={' '}
                  <strong className="text-emerald-300">{formatDZDPlain(lastLineTotal)}</strong>
                </span>
              </div>
            ) : (
              <div
                data-testid="pos-giant-empty-hint"
                className="flex items-center gap-1.5 text-[11px] font-bold text-slate-400 min-w-0"
              >
                <ScanBarcode size={14} className="text-emerald-400/75 shrink-0" />
                <span className="truncate">
                  امسح الباركود للبدء فوراً — أو اضغط{' '}
                  <kbd className="font-mono text-[10px] bg-white/10 text-slate-200 px-1 py-0.2 rounded border border-white/15">
                    /
                  </kbd>{' '}
                  للبحث
                </span>
              </div>
            )}
          </div>

          {/* Left side (RTL): Giant Obsidian-Emerald Digital Total */}
          <div className="shrink-0 flex items-baseline gap-1.5 text-left pl-1" dir="ltr">
            <div
              data-testid="pos-giant-total-amount"
              className={`font-mono tabular-nums font-black tracking-tight leading-[0.95] whitespace-nowrap transition-all ${amountSizeClass} ${
                isExchangeCart
                  ? displayTotalAmount < 0
                    ? 'text-rose-400 drop-shadow-[0_0_22px_rgba(244,63,94,0.38)]'
                    : 'text-cyan-400 drop-shadow-[0_0_24px_rgba(34,211,238,0.42)]'
                  : isReturnMode
                    ? 'text-rose-400 drop-shadow-[0_0_22px_rgba(244,63,94,0.38)]'
                    : isEmpty
                      ? 'text-emerald-400/55 drop-shadow-[0_0_12px_rgba(16,185,129,0.18)]'
                      : 'text-emerald-400 drop-shadow-[0_0_24px_rgba(16,185,129,0.42)]'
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
                isReturnMode ? 'text-rose-300/75' : 'text-emerald-300/75'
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
