import React from 'react';
import type { Product } from '../../../../shared/types';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { Barcode128 } from '../../../../shared/components/Barcode128';

export type LabelTemplate = 'thermal_40x25' | 'thermal_50x30' | 'thermal_60x40' | 'a4_24' | 'a4_40';

export interface ShelfLabelProps {
  product: Product;
  template?: LabelTemplate;
  storeName?: string;
  includeStoreName?: boolean;
  includeWholesalePrice?: boolean;
  includeDate?: boolean;
  className?: string;
}

export const ShelfLabel: React.FC<ShelfLabelProps> = ({
  product,
  template = 'thermal_50x30',
  storeName = 'SuperPOS',
  includeStoreName = false,
  includeWholesalePrice = false,
  includeDate = false,
  className = '',
}) => {
  const barcodeValue = product.barcode?.trim() || '';
  const sellPrice = Number(product.sellPrice ?? 0);
  const wholesalePrice = Number(product.wholesalePrice ?? 0);
  const formatLabelPrice = (val: number): string => {
    const safeVal = Number.isFinite(val) ? val : 0;
    if (Number.isInteger(safeVal)) {
      return safeVal.toLocaleString('fr-FR');
    }
    return formatDZDPlain(safeVal);
  };
  const renderBarcodeSlot = (
    height: number,
    width: string,
    textClassName: string,
    wrapperClass = 'w-full flex justify-center'
  ) => (
    <div className={wrapperClass}>
      {barcodeValue ? (
        <Barcode128
          value={barcodeValue}
          height={height}
          width={width}
          preserveAspectRatio="none"
          textClassName={textClassName}
        />
      ) : (
        <span className="text-[8px] font-bold text-slate-500 border border-dashed border-slate-300 rounded px-1.5 py-0.5">
          بدون باركود
        </span>
      )}
    </div>
  );
  const dateStr = new Date().toLocaleDateString('fr-DZ', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });

  // 1. قالب حراري صغير 40 × 25 مم
  if (template === 'thermal_40x25') {
    return (
      <div
        className={`shelf-label label-40x25 bg-white text-black p-1 flex flex-col justify-between box-border border border-slate-300 rounded overflow-hidden select-none print:border-0 print:p-0.5 ${className}`}
        style={{ width: '40mm', height: '25mm' }}
        dir="rtl"
      >
        <div className="flex items-center justify-between gap-1 leading-tight">
          <span className="font-black text-[11px] truncate flex-1" title={product.name}>
            {product.name}
          </span>
          {includeDate && (
            <span className="text-[8px] font-mono text-slate-500 shrink-0">{dateStr}</span>
          )}
        </div>

        <div className="flex items-baseline justify-between px-0.5">
          <span className="text-[9px] font-bold text-slate-700">السعر:</span>
          <div className="font-black font-mono text-base leading-none tracking-tight">
            <span>{formatLabelPrice(sellPrice)}</span>
            <span className="text-[10px] mr-0.5 font-bold">دج</span>
          </div>
        </div>

        {renderBarcodeSlot(
          18,
          '96%',
          'text-[8px] font-mono tracking-tighter text-black font-bold leading-none',
          'w-full flex justify-center mt-0.5'
        )}
      </div>
    );
  }

  // 2. قالب الرف الكلاسيكي 50 × 30 مم (الأكثر طلباً واستخداماً)
  if (template === 'thermal_50x30') {
    return (
      <div
        className={`shelf-label label-50x30 bg-white text-black p-1.5 flex flex-col justify-between box-border border border-slate-300 rounded overflow-hidden select-none print:border-0 print:p-1 ${className}`}
        style={{ width: '50mm', height: '30mm' }}
        dir="rtl"
      >
        <div className="flex items-start justify-between gap-1 leading-tight">
          <span className="font-black text-[12px] line-clamp-2 flex-1" title={product.name}>
            {product.name}
          </span>
          {includeStoreName && (
            <span className="text-[8px] font-bold text-slate-500 max-w-[15mm] truncate shrink-0">
              {storeName}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between border-y border-dashed border-slate-300 py-0.5 my-0.5">
          <div className="flex items-baseline gap-1 font-mono">
            <span className="text-xl font-black text-black leading-none tracking-tight">
              {formatLabelPrice(sellPrice)}
            </span>
            <span className="text-xs font-black">د.ج</span>
          </div>
          {includeWholesalePrice && wholesalePrice > 0 && (
            <div className="text-[9px] font-bold text-slate-600 font-mono">
              جملة: {formatLabelPrice(wholesalePrice)} دج
            </div>
          )}
          {includeDate && !includeWholesalePrice && (
            <span className="text-[8px] font-mono text-slate-400">{dateStr}</span>
          )}
        </div>

        {renderBarcodeSlot(
          22,
          '96%',
          'text-[9px] font-mono tracking-widest text-black font-bold leading-none mt-0.5'
        )}
      </div>
    );
  }

  // 3. قالب كبير 60 × 40 مم
  if (template === 'thermal_60x40') {
    return (
      <div
        className={`shelf-label label-60x40 bg-white text-black p-2 flex flex-col justify-between box-border border border-slate-300 rounded overflow-hidden select-none print:border-0 print:p-1.5 ${className}`}
        style={{ width: '60mm', height: '40mm' }}
        dir="rtl"
      >
        <div className="flex items-center justify-between border-b pb-0.5">
          <span className="text-[9px] font-extrabold text-slate-600 truncate">{storeName}</span>
          {includeDate && <span className="text-[9px] font-mono text-slate-400">{dateStr}</span>}
        </div>

        <div className="my-1">
          <h4 className="font-black text-[13px] line-clamp-2 leading-tight" title={product.name}>
            {product.name}
          </h4>
        </div>

        <div className="bg-slate-100/90 rounded px-2 py-1 flex items-baseline justify-between border border-slate-200">
          <span className="text-[10px] font-bold text-slate-700">سعر البيع:</span>
          <div className="flex items-baseline gap-1 font-mono">
            <span className="text-2xl font-black text-slate-950 leading-none tracking-tight">
              {formatLabelPrice(sellPrice)}
            </span>
            <span className="text-xs font-bold text-slate-800">دج</span>
          </div>
        </div>

        {includeWholesalePrice && wholesalePrice > 0 && (
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-600 px-1 font-mono">
            <span>سعر الجملة:</span>
            <span>{formatLabelPrice(wholesalePrice)} دج</span>
          </div>
        )}

        {renderBarcodeSlot(
          26,
          '96%',
          'text-[10px] font-mono tracking-widest text-black font-bold mt-0.5',
          'w-full flex justify-center mt-1'
        )}
      </div>
    );
  }

  // 4. قوالب ورق A4 (A4 24 étiquettes 70x37mm أو A4 40 étiquettes 52.5x29.7mm)
  const isA4_24 = template === 'a4_24';
  const widthMm = isA4_24 ? '70mm' : '52.5mm';
  const heightMm = isA4_24 ? '37mm' : '29.7mm';

  return (
    <div
      className={`shelf-label label-a4 bg-white text-black p-1.5 flex flex-col justify-between box-border border border-slate-200 rounded overflow-hidden select-none print:border-0 ${className}`}
      style={{ width: widthMm, height: heightMm }}
      dir="rtl"
    >
      <div className="flex items-start justify-between gap-1 leading-tight">
        <span className="font-black text-[11px] line-clamp-2 flex-1" title={product.name}>
          {product.name}
        </span>
        {includeDate && (
          <span className="text-[8px] font-mono text-slate-400 shrink-0">{dateStr}</span>
        )}
      </div>

      <div className="flex items-baseline justify-between border-y border-dashed border-slate-200 py-0.5">
        <span className="text-[9px] font-bold text-slate-600">السعر:</span>
        <div className="font-black font-mono text-lg leading-none tracking-tight">
          <span>{formatLabelPrice(sellPrice)}</span>
          <span className="text-[10px] mr-0.5 font-bold">د.ج</span>
        </div>
      </div>

      {renderBarcodeSlot(
        isA4_24 ? 24 : 18,
        '94%',
        'text-[8px] font-mono tracking-wider text-black font-bold mt-0.5'
      )}
    </div>
  );
};
