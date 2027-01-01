import { notify } from '../../../../shared/notify';
import type { Product, CartItem, CartAddOptions } from '../../../../shared/types';
import React, { useState, useMemo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { formatDZD } from '../../../../shared/utils/format';
import { motion } from 'framer-motion';
import { Search, Package, Camera, Edit3 } from 'lucide-react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import {
  parseBarcodeOrScale,
  getAdditionalBarcodes,
  getPackTiers,
  type ParseBarcodeOptions,
} from '../../../../shared/utils/scaleBarcode';
import { normalizeAzertyBarcodeInput } from '../../../../shared/utils/normalizeArabic';
import { useStore, type AppState } from '../../../../store/useStore';
import { getAssetUrl, ProductsAPI } from '../../../../api/client';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';
import { emitPosScannerStatus } from '../../../../hooks/useRealtimeSync';
import { BarcodeScannerModal } from '../../../../shared/components/BarcodeScannerModal';
import { useDisplaySettings, type GridDensity } from '../../../../shared/utils/displaySettings';
import { enqueue } from '../../../../db/outbox';
import { uuid } from '../../../../lib/uuid';
import { isTransientNetworkError } from '../../../../shared/utils/offlineMutation';

import { QuickEditProductModal } from './QuickEditProductModal';
import { QuickAddProductModal } from './QuickAddProductModal';
import {
  buildProductsByIdMap,
  canBypassStockGuard,
  getEffectiveShopStock,
  resolveNegativeStockPolicy,
  type NegativeStockPolicyConfig,
} from '../utils/stockAvailability';

const isScaleProductFlag = (product: Product): boolean =>
  Boolean(
    product.unitType === 'kilo' || product.unitType === 'kg' || product.unitType === 'weight'
  );

// 1. مكون البطاقة المعزول (يمنع التشنج)
const getAvatarColor = (name: string) => {
  const colors = [
    'bg-rose-500',
    'bg-blue-500',
    'bg-emerald-500',
    'bg-amber-500',
    'bg-purple-500',
    'bg-teal-500',
    'bg-indigo-500',
    'bg-pink-500',
    'bg-fuchsia-500',
    'bg-cyan-500',
    'bg-sky-500',
    'bg-violet-500',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
};

const MemoizedProductCard = React.memo(
  ({
    product,
    price,
    inCartQty,
    onAdd,
    onEdit,
    isFocused,
    allowNegativeStock,
    negativeStockPolicy,
    isReturnMode = false,
    effectiveStock,
    showImage = true,
    density = 'auto',
  }: {
    product: Product;
    price: number;
    inCartQty: number;
    onAdd: (p: Product, qty: number, isScale: boolean) => void;
    onEdit?: (p: Product) => void;
    isFocused?: boolean;
    allowNegativeStock?: boolean;
    negativeStockPolicy?: NegativeStockPolicyConfig;
    isReturnMode?: boolean;
    effectiveStock?: number;
    showImage?: boolean;
    density?: GridDensity;
  }) => {
    const cardRef = React.useRef<HTMLDivElement>(null);
    const [failedImageUrl, setFailedImageUrl] = React.useState<string | null>(null);
    const hasValidImage = Boolean(product.imageUrl && failedImageUrl !== product.imageUrl);

    React.useEffect(() => {
      if (isFocused && cardRef.current && typeof cardRef.current.scrollIntoView === 'function') {
        cardRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }
    }, [isFocused]);

    const availableStock = effectiveStock ?? product.shopStock;
    const isNegative = availableStock < 0;
    const isOut = availableStock <= 0;
    const canSellBeyondStock = canBypassStockGuard(product, {
      allowNegativeStock,
      negativeStockMode: negativeStockPolicy?.mode,
      blockFefo: negativeStockPolicy?.blockFefo,
      isReturnMode,
    });
    const exceedsCapOnAdd =
      !isReturnMode &&
      product.barcode !== '999999999' &&
      (negativeStockPolicy?.maxCap ?? 0) > 0 &&
      availableStock - 1 < -((negativeStockPolicy?.maxCap ?? 0) + 1e-6);
    const isDisabled = isOut && (!canSellBeyondStock || exceedsCapOnAdd);
    const minSt = product.minStock || 5;
    const isLow = !isOut && availableStock <= minSt;
    const stockBadgeTitle = isNegative
      ? 'مخزون سالب — بانتظار تغطية بفاتورة شراء'
      : isOut && !isDisabled && !isReturnMode
        ? 'نفد — البيع بالسالب مسموح'
        : undefined;

    const cardHeight = !showImage
      ? density === 'compact'
        ? 'h-[88px]'
        : density === 'comfortable'
          ? 'h-[110px]'
          : 'h-[96px]'
      : density === 'compact'
        ? 'h-[116px]'
        : density === 'comfortable'
          ? 'h-[142px]'
          : 'h-[126px]';

    return (
      <div
        ref={cardRef}
        data-testid="product-tile"
        role="button"
        tabIndex={0}
        aria-label={`${product.name} - ${formatDZD(product.sellPrice || product.price)}`}
        onClick={() => {
          if (!isDisabled) onAdd(product, 1, isScaleProductFlag(product));
          else posSounds.playError();
        }}
        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            if (!isDisabled) onAdd(product, 1, isScaleProductFlag(product));
            else posSounds.playError();
          }
        }}
        className={`rounded-2xl border flex flex-col ${cardHeight} cursor-pointer select-none relative group transition-all duration-200 active:scale-[0.97]
        ${
          isFocused
            ? 'border-indigo-500/80 ring-4 ring-indigo-500/20 shadow-lg shadow-indigo-500/10 bg-indigo-50/90 dark:bg-indigo-900/30 backdrop-blur-xl -translate-y-0.5'
            : inCartQty > 0
              ? 'border-indigo-400/80 ring-2 ring-indigo-500/15 shadow-md shadow-indigo-500/10 bg-white/95 dark:bg-slate-800/95 backdrop-blur-xl'
              : isDisabled
                ? 'border-rose-200/40 dark:border-rose-900/30 bg-rose-50/30 dark:bg-rose-950/20 opacity-50 grayscale cursor-not-allowed shadow-none'
                : isOut
                  ? 'border-rose-300/40 dark:border-rose-800/40 bg-rose-50/50 dark:bg-rose-950/30 hover:border-rose-400/70 hover:shadow-md hover:-translate-y-0.5'
                  : isLow
                    ? 'border-amber-300/40 dark:border-amber-700/40 bg-amber-50/30 dark:bg-amber-950/20 hover:border-amber-400/70 hover:shadow-md hover:-translate-y-0.5'
                    : 'border-zinc-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/90 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)] dark:shadow-[0_4px_16px_-4px_rgba(0,0,0,0.3)] hover:shadow-[0_8px_20px_-4px_rgba(79,70,229,0.12)] dark:hover:shadow-[0_10px_24px_-4px_rgba(0,0,0,0.5)] hover:-translate-y-0.5 hover:border-indigo-300/80 dark:hover:border-slate-700'
        }`}
      >
        {showImage ? (
          <div
            className={`w-full flex items-center justify-center relative rounded-t-2xl overflow-hidden bg-[#fafafa] dark:bg-slate-800/40 shrink-0 ${
              density === 'compact' ? 'h-12' : density === 'comfortable' ? 'h-16' : 'h-14'
            }`}
          >
            {hasValidImage && product.imageUrl ? (
              <img
                src={getAssetUrl(product.imageUrl)}
                alt={product.name}
                loading="lazy"
                decoding="async"
                onError={() => setFailedImageUrl(product.imageUrl || null)}
                className="w-full h-full object-contain p-1.5 transition-transform duration-300 group-hover:scale-105"
              />
            ) : (
              <div
                className={`rounded-xl flex items-center justify-center text-white font-black shadow-inner ${getAvatarColor(
                  product.name
                )} opacity-90 transition-transform duration-300 group-hover:scale-105 ${
                  density === 'compact' ? 'w-8 h-8 text-sm' : 'w-9 h-9 text-base'
                }`}
              >
                {product.name.charAt(0).toUpperCase()}
              </div>
            )}

            {/* Stock badge */}
            <span
              title={stockBadgeTitle}
              className={`absolute top-2 right-2 text-[10px] font-sans tabular-nums font-black px-1.5 py-0.5 rounded-lg border shadow-sm backdrop-blur-md
            ${
              isNegative
                ? 'bg-amber-500/90 text-white border-amber-600/60'
                : isOut
                  ? !isDisabled && !isReturnMode
                    ? 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-300/60 dark:border-amber-700/60'
                    : 'bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-300/40 dark:border-rose-800/50'
                  : isLow
                    ? 'bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-300/40 dark:border-amber-700/50'
                    : 'bg-white/90 dark:bg-slate-800/85 text-slate-600 dark:text-slate-300 border-zinc-200/80 dark:border-slate-700/60'
            }`}
            >
              {isNegative ? availableStock : isOut ? 'نفد' : availableStock}
            </span>

            {/* Cart qty badge */}
            {inCartQty > 0 && (
              <span className="absolute top-2 left-2 bg-[#4f46e5] text-white text-[11px] font-sans tabular-nums font-black px-2 py-0.5 rounded-lg border border-white/20 shadow-md shadow-indigo-500/30 animate-[bounce_0.5s_cubic-bezier(0.175,0.885,0.32,1.275)]">
                ×{inCartQty}
              </span>
            )}

            {/* Edit Quick Button */}
            {onEdit && (
              <button
                type="button"
                onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                  e.stopPropagation();
                  onEdit(product);
                }}
                onMouseDown={(e: React.MouseEvent<HTMLButtonElement>) => e.stopPropagation()}
                className="absolute bottom-1.5 left-1.5 z-10 bg-white/90 dark:bg-slate-800/90 backdrop-blur-md border border-slate-200/60 dark:border-slate-700/60 shadow-sm p-1.5 rounded-xl text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-white dark:hover:bg-slate-800 transition-all duration-200 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:shadow-md hover:scale-105"
                title="تعديل سريع"
                aria-label={`تعديل سريع: ${product.name}`}
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="px-3 pt-2 pb-1 flex items-center justify-between">
            <span
              title={stockBadgeTitle}
              className={`text-[10px] font-black px-2 py-0.5 rounded-lg border shadow-sm backdrop-blur-md
            ${
              isNegative
                ? 'bg-amber-500/90 text-white border-amber-600/60'
                : isOut
                  ? !isDisabled && !isReturnMode
                    ? 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-300/60 dark:border-amber-700/60'
                    : 'bg-rose-500/10 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-300/40 dark:border-rose-800/50'
                  : isLow
                    ? 'bg-amber-500/10 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-300/40 dark:border-amber-700/50'
                    : 'bg-white/85 dark:bg-slate-800/85 text-slate-600 dark:text-slate-300 border-slate-200/60 dark:border-slate-700/60'
            }`}
            >
              {isNegative ? availableStock : isOut ? 'نفد' : availableStock}
            </span>
            <div className="flex items-center gap-1">
              {inCartQty > 0 && (
                <span className="bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-[11px] font-black px-2 py-0.5 rounded-lg border border-white/20 shadow-md shadow-indigo-500/30">
                  ×{inCartQty}
                </span>
              )}
              {onEdit && (
                <button
                  type="button"
                  onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                    e.stopPropagation();
                    onEdit(product);
                  }}
                  onMouseDown={(e: React.MouseEvent<HTMLButtonElement>) => e.stopPropagation()}
                  className="bg-white/90 dark:bg-slate-800/90 border border-slate-200/60 dark:border-slate-700/60 shadow-sm p-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 hover:scale-105"
                  title="تعديل سريع"
                  aria-label={`تعديل سريع: ${product.name}`}
                >
                  <Edit3 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={`px-2.5 py-1.5 flex flex-col flex-1 min-h-0 text-right bg-white dark:bg-slate-900/90 ${
            showImage
              ? 'rounded-b-2xl border-t border-zinc-100 dark:border-slate-800/50'
              : 'rounded-b-2xl'
          }`}
        >
          <h3 className="font-bold text-slate-800 dark:text-slate-100 text-xs line-clamp-2 leading-tight group-hover:text-[#4f46e5] dark:group-hover:text-indigo-400 transition-colors">
            {product.name}
          </h3>
          <div className="flex items-center justify-between mt-auto pt-0.5">
            <p
              className={`font-sans tabular-nums font-black text-[13px] tracking-tight ${isOut ? 'text-rose-500 dark:text-rose-400' : 'text-[#4f46e5] dark:text-indigo-400'}`}
            >
              {formatDZD(price)}
            </p>
            {isLow && !isOut && (
              <span className="text-[9px] font-black text-amber-700 dark:text-amber-400 bg-amber-500/10 dark:bg-amber-500/20 border border-amber-500/20 px-1.5 py-0.5 rounded-md">
                ⚠️ قليل
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }
);

export interface ProductGridProps {
  products: Product[];
  categories: string[];
  cart: CartItem[];
  onProductSelect: (
    product: Product,
    qty: number,
    isScale: boolean,
    customPrice?: number,
    options?: CartAddOptions
  ) => void;
  allowNegativeStock?: boolean;
  isReturnMode?: boolean;
  resetSignal?: number;
  isAnyModalOpen?: boolean;
  onReturnFocusToCart?: () => void;
  onBarcodeScanned?: () => void;
  pendingMultiplier?: number;
  onSetPendingMultiplier?: (qty: number) => void;
  onConsumePendingMultiplier?: () => number;
}

export type ProductSortOption = 'default' | 'name-asc' | 'price-asc' | 'price-desc' | 'stock-desc';

export const ProductGrid = React.memo(
  ({
    products,
    categories,
    cart = [],
    onProductSelect,
    allowNegativeStock: propAllowNegativeStock,
    isReturnMode = false,
    resetSignal,
    isAnyModalOpen = false,
    onReturnFocusToCart,
    onBarcodeScanned,
    pendingMultiplier = 1,
    onSetPendingMultiplier,
    onConsumePendingMultiplier,
  }: ProductGridProps) => {
    const storeSettings = useStore((state: AppState) => state.settings);
    const negativeStockPolicy = useMemo(
      () => resolveNegativeStockPolicy(storeSettings, propAllowNegativeStock),
      [storeSettings, propAllowNegativeStock]
    );
    const allowNegativeStock = negativeStockPolicy.mode !== 'off';
    const scaleWeightPrefixesRaw = useStore(
      (state: AppState) => state.settings?.scaleWeightPrefixes
    );
    const scalePricePrefixesRaw = useStore((state: AppState) => state.settings?.scalePricePrefixes);
    const scalePriceDivisorRaw = useStore((state: AppState) => state.settings?.scalePriceDivisor);
    const scaleValidateChecksum = useStore(
      (state: AppState) => state.settings?.scaleValidateChecksum
    );
    const scaleOptions = useMemo<ParseBarcodeOptions>(() => {
      const weightPrefixes =
        typeof scaleWeightPrefixesRaw === 'string' && scaleWeightPrefixesRaw.trim()
          ? scaleWeightPrefixesRaw
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : undefined;
      const pricePrefixes =
        typeof scalePricePrefixesRaw === 'string' && scalePricePrefixesRaw.trim()
          ? scalePricePrefixesRaw
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : undefined;
      const parsedDivisor = Number(scalePriceDivisorRaw);
      const priceDivisor = Number.isFinite(parsedDivisor) && parsedDivisor > 0 ? parsedDivisor : 1;
      return {
        weightPrefixes,
        pricePrefixes,
        priceDivisor,
        validateChecksum:
          typeof scaleValidateChecksum === 'boolean' ? scaleValidateChecksum : undefined,
      };
    }, [
      scaleWeightPrefixesRaw,
      scalePricePrefixesRaw,
      scalePriceDivisorRaw,
      scaleValidateChecksum,
    ]);
    const upsertProduct = useStore((state: AppState) => state.upsertProduct);
    const currentUser = useStore((state: AppState) => state.currentUser);
    const canQuickEdit =
      !currentUser || currentUser.role?.name === 'admin' || currentUser.role?.name === 'manager';
    const canQuickAdd = !currentUser?.role?.name || currentUser.role.name === 'admin';
    const { config: displayConfig } = useDisplaySettings();
    const productsById = useMemo(() => buildProductsByIdMap(products), [products]);

    // searchQuery state removed for performance. using input ref instead.
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('الكل');
    const [sortBy, setSortBy] = useState<ProductSortOption>('default');
    const [displayLimit, setDisplayLimit] = useState(() => {
      if (typeof window !== 'undefined' && window.innerWidth >= 1400) {
        return 36;
      }
      return 25;
    });
    const [editingProduct, setEditingProduct] = useState<Product | null>(null);
    const [focusedIndex, setFocusedIndex] = useState(-1);
    const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
    const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
    const [quickAddBarcode, setQuickAddBarcode] = useState('');
    const [quickAddName, setQuickAddName] = useState('');

    const searchInputRef = React.useRef<HTMLInputElement>(null);
    const gridContainerRef = React.useRef<HTMLDivElement>(null);
    const scrollContainerRef = React.useRef<HTMLDivElement>(null);

    const resolveScaleCustomPrice = (totalPrice?: number, qty?: number): number | undefined => {
      if (totalPrice !== undefined && qty && qty > 0) {
        return Math.round((totalPrice / qty) * 100) / 100;
      }
      return undefined;
    };

    const selectResolvedProduct = (
      result: NonNullable<ReturnType<typeof parseBarcodeOrScale>>,
      explicitMultiplier?: number
    ) => {
      const customPrice =
        result.customPrice ?? resolveScaleCustomPrice(result.totalPrice, result.qty);
      const options: CartAddOptions | undefined =
        result.isWholesale || result.packLabel || result.packUnits || result.packBarcode
          ? {
              isWholesale: result.isWholesale,
              packLabel: result.packLabel,
              packUnits: result.packUnits,
              packBarcode: result.packBarcode,
            }
          : undefined;
      const consumedMul =
        explicitMultiplier !== undefined
          ? explicitMultiplier
          : onConsumePendingMultiplier
            ? onConsumePendingMultiplier()
            : 1;
      const finalQty = !result.isScale && consumedMul > 1 ? result.qty * consumedMul : result.qty;
      if (options) {
        onProductSelect(result.product, finalQty, result.isScale, customPrice, options);
      } else if (customPrice !== undefined) {
        onProductSelect(result.product, finalQty, result.isScale, customPrice);
      } else {
        onProductSelect(result.product, finalQty, result.isScale);
      }
    };

    const handleTileAdd = React.useCallback(
      (product: Product, qty: number, isScale: boolean) => {
        const mul = !isScale && onConsumePendingMultiplier ? onConsumePendingMultiplier() : 1;
        onProductSelect(product, qty * mul, isScale);
        onReturnFocusToCart?.();
      },
      [onProductSelect, onReturnFocusToCart, onConsumePendingMultiplier]
    );

    // Manage search input debounce locally via ref (must always be cleared alongside query reset)
    const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const clearSearchInputAndDebounce = React.useCallback(() => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (searchInputRef.current) {
        searchInputRef.current.value = '';
      }
      setDebouncedQuery('');
    }, []);

    React.useEffect(() => {
      return () => {
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
      };
    }, []);

    const handleCameraScan = (scannedCode: string) => {
      onBarcodeScanned?.();
      const result = parseBarcodeOrScale(scannedCode, products, scaleOptions);
      if (result) {
        selectResolvedProduct(result);
        clearSearchInputAndDebounce();
        setFocusedIndex(-1);
        onReturnFocusToCart?.();
      } else {
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        if (searchInputRef.current) {
          searchInputRef.current.value = scannedCode;
        }
        setDebouncedQuery(scannedCode);
      }
    };

    const scannerEnabled =
      !isAnyModalOpen && !isCameraScannerOpen && !isQuickAddOpen && !editingProduct;
    const anyGridOrOuterModalOpen = !scannerEnabled;
    const prevAnyModalOpenRef = React.useRef(anyGridOrOuterModalOpen);

    React.useEffect(() => {
      const wasOpen = prevAnyModalOpenRef.current;
      prevAnyModalOpenRef.current = anyGridOrOuterModalOpen;
      if (wasOpen && !anyGridOrOuterModalOpen) {
        if (
          typeof document === 'undefined' ||
          !document.querySelector('[role="dialog"], [aria-modal="true"]')
        ) {
          onReturnFocusToCart?.();
        }
      }
    }, [anyGridOrOuterModalOpen, onReturnFocusToCart]);

    const resolveAndSelectBarcode = React.useCallback(
      (scannedCode: string) => {
        if (
          typeof document !== 'undefined' &&
          Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
        ) {
          return;
        }
        onBarcodeScanned?.();
        const result = parseBarcodeOrScale(scannedCode, products, scaleOptions);
        if (result) {
          selectResolvedProduct(result);
          clearSearchInputAndDebounce();
          setFocusedIndex(-1);
          onReturnFocusToCart?.();
        } else {
          posSounds.playError();
          clearSearchInputAndDebounce();
          setFocusedIndex(-1);
          if (!canQuickAdd) {
            notify.warning(`الباركود "${scannedCode}" غير مسجل — إضافة الأصناف متاحة للمدير فقط`);
            onReturnFocusToCart?.();
            return;
          }
          setQuickAddBarcode(scannedCode);
          setQuickAddName('');
          setIsQuickAddOpen(true);
        }
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [
        products,
        scaleOptions,
        canQuickAdd,
        onBarcodeScanned,
        onReturnFocusToCart,
        clearSearchInputAndDebounce,
      ]
    );

    // 🚀 New Global Barcode Scanner Hook with Smart Scale Support and Unknown Barcode Quick Add
    useBarcodeScanner(scannedCode => {
      resolveAndSelectBarcode(scannedCode);
    }, scannerEnabled);

    // Listen for live barcode scans forwarded from the Mobile Companion scanner
    React.useEffect(() => {
      if (!scannerEnabled) return;
      const handlePhoneScan = (event: Event) => {
        if (
          typeof document !== 'undefined' &&
          Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
        ) {
          return;
        }
        type PhoneScanDetail = Product & {
          notFound?: boolean;
          scannedBarcode?: string;
          scaleParsed?: { qty?: number; totalPrice?: number; isScale?: boolean; barcode?: string };
          packParsed?: {
            qty?: number;
            isWholesale?: boolean;
            packLabel?: string;
            packUnits?: number;
            packBarcode?: string;
            customPrice?: number;
          };
        };
        const detail = (event as CustomEvent<PhoneScanDetail | undefined>).detail;
        if (!detail) return;
        const rawScanned = detail.scannedBarcode || detail.barcode;
        if (detail.id != null) {
          const localMatch =
            products.find(p => String(p.id) === String(detail.id)) || (detail as Product);
          if (detail.scaleParsed?.isScale && detail.scaleParsed.qty) {
            selectResolvedProduct({
              product: localMatch,
              qty: detail.scaleParsed.qty,
              isScale: true,
              totalPrice: detail.scaleParsed.totalPrice,
            });
          } else if (detail.packParsed?.qty && detail.packParsed.qty > 0) {
            selectResolvedProduct({
              product: localMatch,
              qty: detail.packParsed.qty,
              isScale: false,
              isWholesale: detail.packParsed.isWholesale,
              packLabel: detail.packParsed.packLabel,
              packUnits: detail.packParsed.packUnits,
              packBarcode: detail.packParsed.packBarcode,
              customPrice: detail.packParsed.customPrice,
            });
          } else if (rawScanned) {
            const parsedScan = parseBarcodeOrScale(
              rawScanned,
              products.includes(localMatch) ? products : [localMatch, ...products],
              scaleOptions
            );
            if (parsedScan && String(parsedScan.product.id) === String(localMatch.id)) {
              selectResolvedProduct(parsedScan);
            } else {
              selectResolvedProduct({ product: localMatch, qty: 1, isScale: false });
            }
          } else {
            selectResolvedProduct({ product: localMatch, qty: 1, isScale: false });
          }
          clearSearchInputAndDebounce();
          setFocusedIndex(-1);
          onBarcodeScanned?.();
          onReturnFocusToCart?.();
          return;
        }
        if (detail.barcode) {
          resolveAndSelectBarcode(detail.barcode);
        }
      };

      window.addEventListener('phone_scan_barcode', handlePhoneScan);
      return () => window.removeEventListener('phone_scan_barcode', handlePhoneScan);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scannerEnabled, products, scaleOptions, resolveAndSelectBarcode]);

    // Broadcast POS live-scanner readiness & modal-blocking status to server for acknowledged mobile scans
    React.useEffect(() => {
      const reportStatus = () => {
        const modalBlocking =
          typeof document !== 'undefined' &&
          Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'));
        emitPosScannerStatus({ ready: scannerEnabled, modalBlocking });
      };
      reportStatus();

      let observer: MutationObserver | null = null;
      if (
        scannerEnabled &&
        typeof document !== 'undefined' &&
        typeof MutationObserver !== 'undefined' &&
        document.body
      ) {
        observer = new MutationObserver(() => {
          reportStatus();
        });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['role', 'aria-modal'],
        });
      }

      return () => {
        observer?.disconnect();
        emitPosScannerStatus({ ready: false, modalBlocking: false });
      };
    }, [scannerEnabled]);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      let val = e.target.value;

      // Normalize AZERTY barcode strings only when the entire input is pure top-row barcode symbols/digits
      const normalizedVal = normalizeAzertyBarcodeInput(val);

      if (normalizedVal !== val) {
        val = normalizedVal;
        e.target.value = normalizedVal;
      }

      const trimmed = val.trim();

      // Supermarket multiplier latch: typing "6*" latches x6 for the next scanned/selected product
      const latchMatch = trimmed.match(/^([1-9]\d{0,2})\*$/);
      if (latchMatch && onSetPendingMultiplier) {
        const parsedMul = Math.min(999, Math.max(1, parseInt(latchMatch[1]!, 10)));
        onSetPendingMultiplier(parsedMul);
        clearSearchInputAndDebounce();
        posSounds.playAdd();
        return;
      }

      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        setDebouncedQuery(trimmed);
      }, 300);
    };

    React.useEffect(() => {
      // Intentional: Reset focused index when search query or category changes
      setFocusedIndex(-1);
    }, [debouncedQuery, selectedCategory]);

    React.useEffect(() => {
      if (resetSignal && resetSignal > 0) {
        clearSearchInputAndDebounce();
        setSelectedCategory('الكل');
        setSortBy('default');
        setFocusedIndex(-1);
        onReturnFocusToCart?.();
      }
    }, [resetSignal, onReturnFocusToCart, clearSearchInputAndDebounce]);

    const [viewportWidth, setViewportWidth] = useState<number>(() =>
      typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280
    );
    const [containerWidth, setContainerWidth] = useState<number>(0);

    React.useEffect(() => {
      if (typeof window === 'undefined') return;
      const handleResize = () => {
        if (window.innerWidth > 0) {
          setViewportWidth(window.innerWidth);
        }
      };
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, []);

    React.useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const updateWidth = () => {
        if (el.clientWidth > 0) {
          setContainerWidth(el.clientWidth);
        }
      };
      updateWidth();
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    // Synchronized responsive Studio layout (respects explicit DisplaySettings column override)
    const gridColumnCount =
      typeof displayConfig.gridColumns === 'number'
        ? displayConfig.gridColumns
        : containerWidth > 0
          ? containerWidth >= 520
            ? 3
            : 2
          : viewportWidth >= 640
            ? 3
            : 2;

    const getColumnsCount = () => {
      if (gridContainerRef.current && typeof window !== 'undefined') {
        try {
          const computed = window.getComputedStyle(gridContainerRef.current);
          const templateCols = computed.gridTemplateColumns;
          if (templateCols && templateCols.includes('px')) {
            const count = templateCols.trim().split(/\s+/).length;
            if (count > 0) return count;
          }
        } catch {
          // fallback
        }
      }
      return gridColumnCount;
    };

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      const columns = getColumnsCount();

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (filteredProducts.length === 0) return;
        setFocusedIndex((prev: number) => {
          if (prev === -1) return 0;
          const next = prev + columns;
          if (next >= visibleProducts.length && displayLimit < filteredProducts.length) {
            setDisplayLimit((l: number) => Math.min(l + 25, filteredProducts.length));
          }
          return next < filteredProducts.length ? next : prev;
        });
      } else if (e.key === 'ArrowUp') {
        if (focusedIndex === -1) return;
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev: number) => {
          if (prev < columns) {
            // Top row: return focus to search input caret
            return -1;
          }
          return prev - columns;
        });
      } else if (e.key === 'ArrowLeft') {
        // If cashier is typing in the input, do not intercept; allow moving text cursor
        if (focusedIndex === -1) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        // RTL: left moves to next element
        setFocusedIndex((prev: number) => {
          const next = prev + 1;
          if (next >= visibleProducts.length && displayLimit < filteredProducts.length) {
            setDisplayLimit((l: number) => Math.min(l + 25, filteredProducts.length));
          }
          return next < filteredProducts.length ? next : prev;
        });
      } else if (e.key === 'ArrowRight') {
        // If cashier is typing in the input, do not intercept; allow moving text cursor
        if (focusedIndex === -1) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        // RTL: right moves to previous element
        setFocusedIndex((prev: number) => {
          const next = prev - 1;
          return next >= 0 ? next : 0;
        });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        clearSearchInputAndDebounce();
        searchInputRef.current?.blur();
        setFocusedIndex(-1);
        onReturnFocusToCart?.();
      } else if (e.key === 'Tab') {
        // Prevent barcode scanner Tab suffix from jumping randomly; return focus to cart
        e.preventDefault();
        e.stopPropagation();
        onReturnFocusToCart?.();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();

        const currentQuery = e.currentTarget.value.trim();

        // 1. Keyboard focused item in the grid
        if (focusedIndex >= 0 && visibleProducts[focusedIndex]) {
          const selectedProduct = visibleProducts[focusedIndex];
          const isOutOfStock = getEffectiveShopStock(selectedProduct, productsById) <= 0;
          if (
            isOutOfStock &&
            !canBypassStockGuard(selectedProduct, {
              allowNegativeStock,
              negativeStockMode: negativeStockPolicy.mode,
              blockFefo: negativeStockPolicy.blockFefo,
              isReturnMode,
            })
          ) {
            posSounds.playError();
            notify.warning(`المنتج "${selectedProduct.name}" نفد من المخزون ولا يمكن إضافته`);
            return;
          }
          const focusedIsScale = isScaleProductFlag(selectedProduct);
          const qty =
            !focusedIsScale && onConsumePendingMultiplier ? onConsumePendingMultiplier() : 1;
          onProductSelect(selectedProduct, qty, focusedIsScale);
          // KEEP focusedIndex active on this product so cashier can press Enter again for +1 quantity!
          return;
        }

        // If search box is empty and no product focused, do nothing (never trigger checkout from input!)
        if (currentQuery === '') {
          return;
        }

        // 1.5 Standalone multiplier latch ("6*" + Enter)
        const standaloneLatch = currentQuery.match(/^([1-9]\d{0,2})\*$/);
        if (standaloneLatch && onSetPendingMultiplier) {
          const parsedMul = Math.min(999, Math.max(1, parseInt(standaloneLatch[1]!, 10)));
          onSetPendingMultiplier(parsedMul);
          clearSearchInputAndDebounce();
          setFocusedIndex(-1);
          posSounds.playAdd();
          return;
        }

        // 1.6 Inline multiplier expression ("6*6130001" or "6*حليب")
        const inlineMulMatch = currentQuery.match(/^([1-9]\d{0,2})\*(.+)$/);
        const explicitMultiplier = inlineMulMatch
          ? Math.min(999, Math.max(1, parseInt(inlineMulMatch[1]!, 10)))
          : undefined;
        const effectiveQuery = inlineMulMatch ? inlineMulMatch[2]!.trim() : currentQuery;

        // 2. Barcode or scale resolution (including short AZERTY top-row barcodes on Enter)
        const normalizedQuery = normalizeAzertyBarcodeInput(effectiveQuery, 3);
        const result =
          parseBarcodeOrScale(effectiveQuery, products, scaleOptions) ??
          (normalizedQuery !== effectiveQuery
            ? parseBarcodeOrScale(normalizedQuery, products, scaleOptions)
            : null);
        if (result) {
          const isOutOfStock = getEffectiveShopStock(result.product, productsById) <= 0;
          if (
            isOutOfStock &&
            !canBypassStockGuard(result.product, {
              allowNegativeStock,
              negativeStockMode: negativeStockPolicy.mode,
              blockFefo: negativeStockPolicy.blockFefo,
              isReturnMode,
            })
          ) {
            posSounds.playError();
            notify.warning(`المنتج "${result.product.name}" نفد من المخزون ولا يمكن إضافته`);
            return;
          }
          selectResolvedProduct(result, explicitMultiplier);
          clearSearchInputAndDebounce();
          setFocusedIndex(-1);
          onBarcodeScanned?.();
          onReturnFocusToCart?.();
          return;
        }

        if (/^\d{8,}$/.test(normalizedQuery) || /^\d{8,}$/.test(effectiveQuery)) {
          posSounds.playError();
          notify.warning('لم يتم العثور على منتج بهذا الباركود أو رمز التحقق غير صالح');
          return;
        }

        // 3. Exactly one matching product
        if (visibleProducts.length === 1) {
          const singleProduct = visibleProducts[0]!;
          const isOutOfStock = getEffectiveShopStock(singleProduct, productsById) <= 0;
          if (
            isOutOfStock &&
            !canBypassStockGuard(singleProduct, {
              allowNegativeStock,
              negativeStockMode: negativeStockPolicy.mode,
              blockFefo: negativeStockPolicy.blockFefo,
              isReturnMode,
            })
          ) {
            posSounds.playError();
            notify.warning(`المنتج "${singleProduct.name}" نفد من المخزون ولا يمكن إضافته`);
            return;
          }
          const singleIsScale = isScaleProductFlag(singleProduct);
          const mul = !singleIsScale
            ? (explicitMultiplier ??
              (onConsumePendingMultiplier ? onConsumePendingMultiplier() : 1))
            : 1;
          onProductSelect(singleProduct, mul, singleIsScale);
          clearSearchInputAndDebounce();
          setFocusedIndex(-1);
          onReturnFocusToCart?.();
          return;
        }

        // 4. Multiple matching products: focus first product for rapid keyboard review
        if (visibleProducts.length > 1) {
          setFocusedIndex(0);
          return;
        }

        // 5. No products match - trigger quick add (admin only) for unknown barcode or product name
        posSounds.playError();
        if (!canQuickAdd) {
          notify.warning('لم يتم العثور على المنتج — إضافة الأصناف الجديدة متاحة للمدير فقط');
          return;
        }
        if (/^\d{3,}$/.test(currentQuery)) {
          setQuickAddBarcode(currentQuery);
          setQuickAddName('');
        } else {
          setQuickAddBarcode('');
          setQuickAddName(currentQuery);
        }
        setIsQuickAddOpen(true);
      }
    };

    // Pre-index barcodes and search strings once per products change (keeps 10k filtering instant)
    const indexedProducts = useMemo(() => {
      return products.map((p: Product) => ({
        product: p,
        nameLower: p.name ? p.name.toLowerCase() : '',
        barcode: p.barcode || '',
        wholesaleBarcode: p.wholesaleBarcode || '',
        additionalBarcodes: getAdditionalBarcodes(p),
        packBarcodes: getPackTiers(p).map(t => t.barcode),
      }));
    }, [products]);

    const filteredProducts = useMemo(() => {
      const strippedRaw = debouncedQuery
        .trim()
        .replace(/^[1-9]\d{0,2}\*/, '')
        .trim();
      const q = strippedRaw.toLowerCase();
      const list: Product[] = [];
      for (const entry of indexedProducts) {
        const p = entry.product;
        const matchesCategory = selectedCategory === 'الكل' || p.category === selectedCategory;
        if (!matchesCategory) continue;
        if (!q) {
          list.push(p);
          continue;
        }

        if (entry.nameLower.includes(q)) {
          list.push(p);
          continue;
        }
        if (entry.barcode.includes(strippedRaw) || entry.wholesaleBarcode.includes(strippedRaw)) {
          list.push(p);
          continue;
        }
        if (
          entry.additionalBarcodes.some(b => b.includes(strippedRaw)) ||
          entry.packBarcodes.some(b => b.includes(strippedRaw))
        ) {
          list.push(p);
        }
      }

      if (sortBy === 'default') {
        return list;
      }

      const sorted = [...list];
      switch (sortBy) {
        case 'name-asc':
          return sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
        case 'price-asc':
          return sorted.sort(
            (a, b) => (a.sellPrice ?? a.price ?? 0) - (b.sellPrice ?? b.price ?? 0)
          );
        case 'price-desc':
          return sorted.sort(
            (a, b) => (b.sellPrice ?? b.price ?? 0) - (a.sellPrice ?? a.price ?? 0)
          );
        case 'stock-desc':
          return sorted.sort(
            (a, b) =>
              getEffectiveShopStock(b, productsById) - getEffectiveShopStock(a, productsById)
          );
        default:
          return sorted;
      }
    }, [indexedProducts, productsById, selectedCategory, debouncedQuery, sortBy]);

    // Intentional: Manual memoization prevents expensive re-renders of the grid
    const visibleProducts = useMemo(
      () => filteredProducts.slice(0, displayLimit),
      [filteredProducts, displayLimit]
    );

    const categoryCounts = useMemo(() => {
      const counts = new Map<string, number>();
      for (const p of products) {
        if (p.category) {
          counts.set(p.category, (counts.get(p.category) || 0) + 1);
        }
      }
      return counts;
    }, [products]);

    const cartQtyById = useMemo(() => {
      const map = new Map<string | number, number>();
      for (const item of cart) {
        map.set(item.id, (map.get(item.id) || 0) + item.qty);
      }
      return map;
    }, [cart]);

    const rowCount = Math.ceil(visibleProducts.length / gridColumnCount);
    const rowHeightEstimate = !displayConfig.showProductImages
      ? displayConfig.gridDensity === 'compact'
        ? 96
        : displayConfig.gridDensity === 'comfortable'
          ? 126
          : 108
      : displayConfig.gridDensity === 'compact'
        ? 124
        : displayConfig.gridDensity === 'comfortable'
          ? 158
          : 138;

    const rowVirtualizer = useVirtualizer({
      count: rowCount,
      getScrollElement: () => scrollContainerRef.current,
      estimateSize: () => rowHeightEstimate,
      overscan: 3,
    });

    React.useEffect(() => {
      rowVirtualizer.measure();
    }, [rowVirtualizer, rowHeightEstimate, gridColumnCount]);

    const virtualRows = rowVirtualizer.getVirtualItems();
    const shouldUseRowVirtualization =
      visibleProducts.length >= 24 &&
      (scrollContainerRef.current?.clientHeight ?? 0) > 0 &&
      virtualRows.length > 0;

    React.useEffect(() => {
      if (focusedIndex >= 0 && shouldUseRowVirtualization) {
        const targetRow = Math.floor(focusedIndex / Math.max(1, gridColumnCount));
        rowVirtualizer.scrollToIndex(targetRow, { align: 'auto' });
      }
    }, [focusedIndex, shouldUseRowVirtualization, gridColumnCount, rowVirtualizer]);

    const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
      if (scrollHeight - scrollTop <= clientHeight + 100) {
        if (displayLimit < filteredProducts.length) {
          setDisplayLimit((prev: number) => Math.min(prev + 50, filteredProducts.length));
        }
      }
    };

    const handleSaveEdit = async (updatedProduct: Product) => {
      const previousProduct = products.find(p => String(p.id) === String(updatedProduct.id));
      const {
        shopStock: _omitShop,
        warehouseStock: _omitWh,
        expiryBatches: _omitBatches,
        ...safeUpdatePayload
      } = updatedProduct;

      const buildNormalizedOfflineProduct = (
        payloadToQueue: Product & { forcePrice?: boolean }
      ): Product & { forcePrice?: boolean } => ({
        ...payloadToQueue,
        sellPriceCents: Math.round((Number(payloadToQueue.sellPrice) || 0) * 100),
        buyPriceCents: Math.round((Number(payloadToQueue.buyPrice) || 0) * 100),
        wholesalePriceCents: Math.round((Number(payloadToQueue.wholesalePrice) || 0) * 100),
        semiWholesalePriceCents: Math.round((Number(payloadToQueue.semiWholesalePrice) || 0) * 100),
        creditPriceCents: Math.round((Number(payloadToQueue.creditPrice) || 0) * 100),
      });

      const queueOfflineEdit = async (payloadToQueue: Product & { forcePrice?: boolean }) => {
        const idempotencyKey = uuid();
        const normalizedProduct = buildNormalizedOfflineProduct(payloadToQueue);
        const {
          shopStock: _oShop,
          warehouseStock: _oWh,
          expiryBatches: _oBatches,
          ...networkPayload
        } = normalizedProduct;
        await enqueue({
          endpoint: `/api/products/${updatedProduct.id}`,
          method: 'PUT',
          payload: { ...networkPayload, idempotencyKey },
          idempotencyKey,
          rollback: previousProduct
            ? { type: 'product_update_optimistic', previousProduct }
            : undefined,
        });
        upsertProduct(normalizedProduct);
        setEditingProduct(null);
        posSounds.playSuccess();
        notify.info('تم حفظ تعديل المنتج محلياً — ستتم المزامنة عند توفر السيرفر.');
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await queueOfflineEdit(updatedProduct);
        return;
      }

      try {
        const res = await ProductsAPI.update(updatedProduct.id, safeUpdatePayload);
        if (res?.success && res.product) {
          upsertProduct(res.product);
          setEditingProduct(null);
          posSounds.playSuccess();
        }
      } catch (err: unknown) {
        if (isTransientNetworkError(err)) {
          await queueOfflineEdit(updatedProduct);
          return;
        }
        if (
          err instanceof Error &&
          err.name === 'AppError' &&
          (err as { payload?: { code?: string } }).payload?.code === 'PRICE_BELOW_COST'
        ) {
          const confirmed = await notify.confirm(
            'سعر البيع أقل من سعر الشراء! هل هذا تخفيض أو اقتراب انتهاء الصلاحية؟ (موافقة للمتابعة)'
          );
          if (confirmed) {
            const forcedPayload = { ...safeUpdatePayload, forcePrice: true };
            try {
              const resForce = await ProductsAPI.update(updatedProduct.id, forcedPayload);
              if (resForce?.success && resForce.product) {
                upsertProduct(resForce.product);
                setEditingProduct(null);
                posSounds.playSuccess();
              }
            } catch (forceErr) {
              if (isTransientNetworkError(forceErr)) {
                await queueOfflineEdit({ ...updatedProduct, forcePrice: true });
                return;
              }
              console.error('Error updating product (forced):', forceErr);
              notify.error('حدث خطأ أثناء التحديث.');
            }
          }
        } else {
          const isForbidden =
            (err as { status?: number })?.status === 403 ||
            (err instanceof Error && err.message?.includes('403')) ||
            (err as { payload?: { error?: string } })?.payload?.error?.includes('permission');
          if (isForbidden) {
            notify.error('ليس لديك صلاحية لتعديل بيانات المنتج (مطلوب حساب مدير).');
          } else {
            console.error('Error updating product:', err);
            notify.error('حدث خطأ أثناء التحديث.');
          }
        }
      }
    };

    return (
      <div className="flex flex-col h-full bg-[#fafafa] dark:bg-slate-950 relative">
        {/* Quick Edit Modal */}
        {editingProduct && (
          <QuickEditProductModal
            product={editingProduct}
            onClose={() => setEditingProduct(null)}
            onSave={handleSaveEdit}
          />
        )}

        {/* Quick Add Modal for unknown barcode / product */}
        {canQuickAdd && isQuickAddOpen && (
          <QuickAddProductModal
            isOpen={isQuickAddOpen}
            initialBarcode={quickAddBarcode}
            initialName={quickAddName}
            onClose={() => {
              setIsQuickAddOpen(false);
              setQuickAddBarcode('');
              setQuickAddName('');
              onReturnFocusToCart?.();
            }}
            onSuccess={createdProduct => {
              onProductSelect(createdProduct, 1, false);
              if (searchInputRef.current) searchInputRef.current.value = '';
              setDebouncedQuery('');
              setFocusedIndex(-1);
              setIsQuickAddOpen(false);
              setQuickAddBarcode('');
              setQuickAddName('');
              onReturnFocusToCart?.();
            }}
          />
        )}

        {/* شريط البحث */}
        <div className="px-3 py-2 bg-white dark:bg-slate-900/95 backdrop-blur-xl border-b border-zinc-200 dark:border-slate-800/80 shrink-0 shadow-[0_4px_20px_-10px_rgba(0,0,0,0.03)] z-10 sticky top-0">
          <div className="relative mb-1.5 flex items-center gap-1.5">
            <div className="relative flex-1">
              <input
                id="pos-product-search"
                ref={searchInputRef}
                type="text"
                defaultValue=""
                onChange={handleInputChange}
                onKeyDown={handleSearchKeyDown}
                placeholder={
                  pendingMultiplier > 1
                    ? `وضع المضاعفة (×${pendingMultiplier}) — امسح الباركود أو اختر السلعة...`
                    : 'ابحث بالاسم أو امسح الباركود...'
                }
                className="w-full h-9 pl-12 pr-10 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/60 focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all outline-none text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 shadow-inner"
              />
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 bg-indigo-50 dark:bg-indigo-950/40 rounded-lg text-indigo-600 dark:text-indigo-400">
                <Search className="w-3.5 h-3.5" />
              </div>
              {!debouncedQuery && (
                <kbd
                  aria-hidden="true"
                  title="اضغط / أو Ctrl+F للبحث السريع"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[10px] font-black text-slate-400 dark:text-slate-500 bg-white/90 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-700 px-1.5 py-0.5 rounded-md shadow-2xs"
                >
                  /
                </kbd>
              )}
              {debouncedQuery && (
                <button
                  onClick={() => {
                    clearSearchInputAndDebounce();
                    setFocusedIndex(-1);
                    setTimeout(() => searchInputRef.current?.focus(), 10);
                  }}
                  onMouseDown={(e: React.MouseEvent<HTMLButtonElement>) => e.preventDefault()}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-bold bg-slate-100 dark:bg-slate-700/70 px-2 py-0.5 rounded-lg transition-colors"
                >
                  مسح
                </button>
              )}
            </div>
            <div className="relative shrink-0">
              <select
                aria-label="ترتيب المنتجات"
                data-testid="product-sort-select"
                value={sortBy}
                onChange={e => setSortBy(e.target.value as ProductSortOption)}
                className="h-9 px-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 dark:bg-slate-800/80 dark:hover:bg-slate-800 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700/80 text-xs font-bold transition-all outline-none cursor-pointer"
              >
                <option value="default">الترتيب الافتراضي</option>
                <option value="name-asc">أبجدياً (أ - ي)</option>
                <option value="price-asc">السعر (الأقل أولاً)</option>
                <option value="price-desc">السعر (الأعلى أولاً)</option>
                <option value="stock-desc">المتوفر في المخزن</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setIsCameraScannerOpen(true)}
              title="مسح الباركود عبر كاميرا الجهاز"
              className="h-9 px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 flex items-center justify-center transition-all active:scale-95 shrink-0"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          <BarcodeScannerModal
            isOpen={isCameraScannerOpen}
            onClose={() => setIsCameraScannerOpen(false)}
            onScan={handleCameraScan}
          />

          {/* Categories Horizontal Scrollable Pills */}
          <div
            data-testid="category-pills-strip"
            className="flex items-center gap-1.5 pb-1 pt-0.5 px-0.5 w-full overflow-x-auto custom-scrollbar"
          >
            <motion.button
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                setSelectedCategory('الكل');
                setDisplayLimit(50);
              }}
              className={`shrink-0 relative flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-black transition-all duration-300 border whitespace-nowrap ${
                selectedCategory === 'الكل'
                  ? 'bg-[#4f46e5] text-white shadow-sm shadow-indigo-500/20 border-[#4f46e5]'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-zinc-50 dark:hover:bg-slate-700 hover:border-zinc-300 dark:hover:border-slate-600 border-zinc-200 dark:border-slate-700'
              }`}
            >
              <span className="text-center">الكل</span>
              <span
                className={`text-[9px] font-sans tabular-nums px-1.5 py-0.2 rounded font-bold inline-block ${selectedCategory === 'الكل' ? 'bg-white/20 text-white' : 'bg-zinc-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'}`}
              >
                {products.length}
              </span>
            </motion.button>

            {categories.map((category: string) => {
              const cnt = categoryCounts.get(category) || 0;
              const isSelected = selectedCategory === category;

              const gradientColors = [
                'from-indigo-500 to-blue-600',
                'from-emerald-500 to-teal-600',
                'from-rose-500 to-pink-600',
                'from-amber-500 to-orange-600',
                'from-purple-500 to-fuchsia-600',
              ];
              const colorIdx = category.length % gradientColors.length;
              const bgGradient = gradientColors[colorIdx];

              return (
                <motion.button
                  key={category}
                  whileTap={{ scale: 0.95 }}
                  onClick={() => {
                    setSelectedCategory(category);
                    setDisplayLimit(50);
                  }}
                  className={`shrink-0 relative flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-black transition-all duration-300 border overflow-hidden whitespace-nowrap ${
                    isSelected
                      ? `bg-gradient-to-r ${bgGradient} text-white shadow-sm border-transparent`
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-600 border-slate-200 dark:border-slate-700 shadow-xs'
                  }`}
                >
                  {isSelected && (
                    <motion.div
                      layoutId="category-active-bg"
                      className="absolute inset-0 bg-black/10 mix-blend-overlay"
                    />
                  )}

                  <span className="relative z-10 text-center">{category}</span>

                  <span
                    className={`relative z-10 text-[9px] px-1.5 py-0.2 rounded font-bold transition-colors inline-block ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {cnt}
                  </span>
                </motion.button>
              );
            })}
          </div>
        </div>

        {/* شبكة المنتجات (Lazy + Row Virtualization for Large Catalogs) */}
        <div
          ref={scrollContainerRef}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-2.5 custom-scrollbar"
          onScroll={handleScroll}
        >
          {shouldUseRowVirtualization ? (
            <div
              ref={gridContainerRef}
              data-testid="product-grid-cells"
              data-grid-cols={gridColumnCount}
              className="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {virtualRows.map(vRow => {
                const startIdx = vRow.index * gridColumnCount;
                const rowItems = visibleProducts.slice(startIdx, startIdx + gridColumnCount);
                return (
                  <div
                    key={vRow.key}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vRow.start}px)`,
                      gridTemplateColumns: `repeat(${gridColumnCount}, minmax(0, 1fr))`,
                    }}
                    className={
                      displayConfig.gridDensity === 'compact'
                        ? 'grid gap-2 pb-2'
                        : displayConfig.gridDensity === 'comfortable'
                          ? 'grid gap-4 pb-4'
                          : 'grid gap-3 pb-3'
                    }
                  >
                    {rowItems.map((product: Product, offset: number) => {
                      const index = startIdx + offset;
                      const qtyInCart = cartQtyById.get(product.id) ?? 0;
                      return (
                        <MemoizedProductCard
                          key={product.id}
                          product={product}
                          price={product.sellPrice}
                          inCartQty={qtyInCart}
                          onAdd={handleTileAdd}
                          onEdit={canQuickEdit ? setEditingProduct : undefined}
                          isFocused={index === focusedIndex}
                          allowNegativeStock={allowNegativeStock}
                          negativeStockPolicy={negativeStockPolicy}
                          isReturnMode={isReturnMode}
                          effectiveStock={getEffectiveShopStock(product, productsById)}
                          showImage={displayConfig.showProductImages}
                          density={displayConfig.gridDensity}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              ref={gridContainerRef}
              data-testid="product-grid-cells"
              data-grid-cols={gridColumnCount}
              style={
                typeof displayConfig.gridColumns === 'number'
                  ? { gridTemplateColumns: `repeat(${gridColumnCount}, minmax(0, 1fr))` }
                  : undefined
              }
              className={
                displayConfig.gridDensity === 'compact'
                  ? 'grid grid-cols-2 sm:grid-cols-3 gap-2'
                  : displayConfig.gridDensity === 'comfortable'
                    ? 'grid grid-cols-2 sm:grid-cols-3 gap-4'
                    : 'grid grid-cols-2 sm:grid-cols-3 gap-3'
              }
            >
              {visibleProducts.map((product: Product, index: number) => {
                const qtyInCart = cartQtyById.get(product.id) ?? 0;
                return (
                  <MemoizedProductCard
                    key={product.id}
                    product={product}
                    price={product.sellPrice}
                    inCartQty={qtyInCart}
                    onAdd={handleTileAdd}
                    onEdit={canQuickEdit ? setEditingProduct : undefined}
                    isFocused={index === focusedIndex}
                    allowNegativeStock={allowNegativeStock}
                    negativeStockPolicy={negativeStockPolicy}
                    isReturnMode={isReturnMode}
                    effectiveStock={getEffectiveShopStock(product, productsById)}
                    showImage={displayConfig.showProductImages}
                    density={displayConfig.gridDensity}
                  />
                );
              })}
            </div>
          )}

          {visibleProducts.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 dark:text-slate-500 gap-4 opacity-75">
              <div className="w-24 h-24 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center">
                <Package className="w-12 h-12" />
              </div>
              <p className="text-lg font-bold">لا توجد منتجات مطابقة</p>
            </div>
          )}
        </div>
      </div>
    );
  }
);

ProductGrid.displayName = 'ProductGrid';
