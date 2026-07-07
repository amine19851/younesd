import React, { useState } from 'react';
import { notify } from '../../../../../shared/notify';
import {
  Trash2,
  Edit2,
  CheckCircle2,
  Package,
  Check,
  RefreshCw,
  AlertTriangle,
  Plus,
  X,
} from 'lucide-react';
import type { OCRProduct } from '../../utils/ocrParser';
import type { Product } from '../../../../../shared/types';

import { uuid } from '../../../../../lib/uuid';
import { getApiBase } from '../../../../../api/client';
import { toCents } from '../../../../../core/financial/money';

interface OCRExtractionTableProps {
  products: Product[];
  ocrExtractedProducts: OCRProduct[];
  setOcrExtractedProducts: React.Dispatch<React.SetStateAction<OCRProduct[]>>;
  filteredProducts: OCRProduct[];
}

export function OCRExtractionTable({
  products,
  ocrExtractedProducts,
  setOcrExtractedProducts,
  filteredProducts,
}: OCRExtractionTableProps) {
  const [editingCell, setEditingCell] = useState<{
    id: string | number;
    field: keyof OCRProduct;
  } | null>(null);
  const [editValue, setEditValue] = useState<string>('');
  const [showAddRow, setShowAddRow] = useState(false);

  const handleEditSave = (id: string | number, field: keyof OCRProduct) => {
    setOcrExtractedProducts((prev: OCRProduct[]) =>
      prev.map((p: OCRProduct) => {
        if (p.id === id) {
          return {
            ...p,
            [field]:
              field === 'name' || field === 'barcode' ? editValue : Number(editValue) || editValue,
            verified: true,
          };
        }
        return p;
      })
    );
    setEditingCell(null);
  };

  const handleDeleteRow = (id: string | number) => {
    setOcrExtractedProducts((prev: OCRProduct[]) => prev.filter((p: OCRProduct) => p.id !== id));
  };

  const handleAddManualRow = (name: string, qty: number, buyPrice: number, sellPrice: number) => {
    const newId = `tmp_${uuid()}`;
    setOcrExtractedProducts((prev: OCRProduct[]) => [
      ...prev,
      {
        id: newId,
        name,
        barcode: '',
        buyPrice,
        sellPrice,
        margin: (((sellPrice - buyPrice) / sellPrice) * 100).toFixed(1) + '%',
        qty,
        unit: 'حبة',
        status: 'إضافة يدوية',
        category: 'غير مصنف',
        isNew: true,
        confidence: 100,
        verified: true,
      },
    ]);
    setShowAddRow(false);
  };

  return (
    <div className="overflow-x-auto flex-1">
      <table className="w-full text-right border-collapse text-sm">
        <thead>
          <tr className="bg-slate-50/50 text-slate-500 border-b border-slate-200 text-xs">
            <th className="p-3 font-bold w-12 text-center">
              <input
                type="checkbox"
                className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                checked={
                  ocrExtractedProducts.length > 0 &&
                  ocrExtractedProducts.every((p: OCRProduct) => p.isSelected)
                }
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  setOcrExtractedProducts((prev: OCRProduct[]) =>
                    prev.map((p: OCRProduct) => ({ ...p, isSelected: e.target.checked }))
                  )
                }
              />
            </th>
            <th className="p-3 font-bold">المنتج</th>
            <th className="p-3 font-bold text-center">الكمية</th>
            <th className="p-3 font-bold text-center">سعر الشراء</th>
            <th className="p-3 font-bold text-center text-emerald-600">سعر البيع</th>
            <th className="p-3 font-bold text-center">الثقة</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
          {filteredProducts.map((p: OCRProduct) => {
            const hasPriceHike = p.priceIncreased;
            const storeMatch = products.find((sp: Product) => sp.barcode === p.barcode);
            const currentMargin = Math.round(
              ((toCents(p.sellPrice) - toCents(p.buyPrice)) / toCents(p.sellPrice)) * 100
            );
            const suggestedSellPrice = Math.ceil(p.buyPrice / 0.85 / 5) * 5;

            return (
              <tr
                key={p.id}
                className={`transition-colors group ${p.isSelected ? 'hover:bg-indigo-50/30' : 'bg-slate-50/50 opacity-60 grayscale'}`}
              >
                {/* Checkbox and Delete button */}
                <td className="p-2 text-center flex flex-col items-center gap-2">
                  <input
                    type="checkbox"
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                    checked={p.isSelected}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setOcrExtractedProducts((prev: OCRProduct[]) =>
                        prev.map((x: OCRProduct) =>
                          x.id === p.id ? { ...x, isSelected: e.target.checked } : x
                        )
                      )
                    }
                  />
                  <button
                    onClick={() => handleDeleteRow(p.id)}
                    className="w-6 h-6 rounded-lg bg-slate-50 hover:bg-rose-100 text-slate-300 hover:text-rose-600 flex items-center justify-center transition-colors opacity-0 group-hover:opacity-100"
                    title="حذف هذا السطر"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </td>
                <td className="p-3">
                  <div>
                    {editingCell?.id === p.id && editingCell?.field === 'name' ? (
                      <input
                        autoFocus
                        className="border border-indigo-400 rounded px-2 py-1 text-sm w-full outline-none focus:ring-2 focus:ring-indigo-200"
                        value={editValue}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                          setEditValue(e.target.value)
                        }
                        onBlur={() => handleEditSave(p.id, 'name')}
                        onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) =>
                          e.key === 'Enter' && handleEditSave(p.id, 'name')
                        }
                      />
                    ) : (
                      <span
                        className="font-bold text-slate-800 flex items-center gap-1.5 group-hover:text-indigo-700 cursor-pointer"
                        onClick={() => {
                          setEditingCell({ id: p.id, field: 'name' });
                          setEditValue(p.name);
                        }}
                      >
                        {p.name}
                        <Edit2 className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100" />
                        {p.isNew && (
                          <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-[9px] rounded font-black border border-blue-200">
                            جديد
                          </span>
                        )}
                      </span>
                    )}
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-mono border border-slate-200">
                        {p.barcode || '—'}
                      </span>
                      {storeMatch && (
                        <span className="text-[9px] text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 flex items-center gap-0.5">
                          <CheckCircle2 className="w-3 h-3" />
                          بالمخزن
                        </span>
                      )}
                    </div>
                  </div>
                </td>

                <td className="p-3 text-center">
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-50 text-indigo-700 font-bold text-xs border border-indigo-100">
                    <Package className="w-3 h-3" /> {p.qty} {p.unit}
                  </span>
                  {p.isMathCorrected && (
                    <div className="text-[9px] text-amber-600 bg-amber-50 px-1 py-0.5 rounded border border-amber-200 mt-1 font-bold">
                      تم التصحيح الرياضي 🧮
                    </div>
                  )}
                  {p.convertedQty !== undefined && (
                    <div className="text-[9px] text-slate-500 font-bold mt-1">
                      ➔ {p.convertedQty} حبة
                    </div>
                  )}
                </td>

                <td className="p-3 text-center font-mono">
                  {editingCell?.id === p.id && editingCell?.field === 'buyPrice' ? (
                    <input
                      autoFocus
                      type="number"
                      className="border border-indigo-400 rounded px-2 py-1 text-sm w-16 text-center outline-none focus:ring-2 focus:ring-indigo-200"
                      value={editValue}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setEditValue(e.target.value)
                      }
                      onBlur={() => handleEditSave(p.id, 'buyPrice')}
                      onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) =>
                        e.key === 'Enter' && handleEditSave(p.id, 'buyPrice')
                      }
                    />
                  ) : (
                    <div className="flex flex-col items-center">
                      <span
                        className={`text-sm cursor-pointer ${hasPriceHike ? 'text-rose-600 font-black' : 'text-slate-700'}`}
                        onClick={() => {
                          setEditingCell({ id: p.id, field: 'buyPrice' });
                          setEditValue(p.buyPrice.toString());
                        }}
                      >
                        {p.buyPrice} دج
                      </span>
                      {hasPriceHike && (
                        <span className="text-[9px] text-rose-500 mt-0.5">
                          ↑ من {p.oldBuyPrice}
                        </span>
                      )}
                    </div>
                  )}
                </td>

                <td className="p-3 text-center">
                  {editingCell?.id === p.id && editingCell?.field === 'sellPrice' ? (
                    <input
                      autoFocus
                      type="number"
                      className="border border-indigo-400 rounded px-2 py-1 text-sm w-16 text-center outline-none focus:ring-2 focus:ring-indigo-200"
                      value={editValue}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setEditValue(e.target.value)
                      }
                      onBlur={() => handleEditSave(p.id, 'sellPrice')}
                      onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) =>
                        e.key === 'Enter' && handleEditSave(p.id, 'sellPrice')
                      }
                    />
                  ) : (
                    <div className="flex flex-col items-center">
                      <span
                        className={`font-mono font-black text-sm px-2 py-1 rounded-lg border cursor-pointer ${currentMargin < 15 && hasPriceHike ? 'bg-rose-100 text-rose-700 border-rose-300' : 'bg-emerald-50 text-emerald-600 border-emerald-100'}`}
                        onClick={() => {
                          setEditingCell({ id: p.id, field: 'sellPrice' });
                          setEditValue(p.sellPrice.toString());
                        }}
                      >
                        {p.sellPrice} دج
                      </span>
                      {hasPriceHike && currentMargin < 15 && (
                        <span
                          onClick={() =>
                            setOcrExtractedProducts((prev: OCRProduct[]) =>
                              prev.map((x: OCRProduct) =>
                                x.id === p.id
                                  ? { ...x, sellPrice: suggestedSellPrice, verified: true }
                                  : x
                              )
                            )
                          }
                          className="text-[10px] text-white bg-rose-600 hover:bg-rose-700 px-1.5 py-0.5 rounded cursor-pointer mt-1 font-bold flex items-center gap-1"
                        >
                          مقترح: {suggestedSellPrice} <Check className="w-3 h-3" />
                        </span>
                      )}
                    </div>
                  )}
                </td>

                <td className="p-3 text-center relative">
                  {p.matchType === 'exact' || p.matchType === 'alias' ? (
                    <span
                      className="text-[10px] px-2 py-1 rounded font-bold border flex items-center justify-center gap-1 mx-auto w-fit bg-emerald-50 text-emerald-700 border-emerald-200"
                      title={
                        p.matchType === 'alias'
                          ? 'تم التعرف عليه من خلال نظام الأسماء البديلة'
                          : 'تطابق تام مع قاعدة البيانات'
                      }
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {p.matchType === 'alias' ? 'معروف مسبقاً' : 'تطابق تام'}
                    </span>
                  ) : p.matchType === 'fuzzy' ? (
                    <span
                      className="text-[10px] px-2 py-1 rounded font-bold border flex items-center justify-center gap-1 mx-auto w-fit bg-amber-50 text-amber-700 border-amber-300"
                      title="تطابق تقريبي، يرجى التأكد أو ربطه بمنتج موجود"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      تقريبي
                    </span>
                  ) : (
                    <span
                      className="text-[10px] px-2 py-1 rounded font-bold border flex items-center justify-center gap-1 mx-auto w-fit bg-rose-50 text-rose-700 border-rose-300"
                      title="لم يتم التعرف عليه، سيتم إضافته كمنتج جديد"
                    >
                      <Plus className="w-3 h-3" />
                      منتج جديد
                    </span>
                  )}

                  {(p.matchType === 'new' || p.matchType === 'fuzzy') && (
                    <button
                      onClick={() => {
                        const linkedName = prompt(
                          'لربط هذا المنتج بمنتج موجود في المخزن حتى يتعرف عليه النظام مستقبلاً، أدخل اسم المنتج الموجود في المخزن:'
                        );
                        if (linkedName) {
                          const internalProd = products.find((prod: Product) =>
                            prod.name.toLowerCase().includes(linkedName.toLowerCase())
                          );
                          if (internalProd) {
                            fetch(`${getApiBase()}/ocr/save-alias`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                supplierItemName: p.name,
                                internalProductId: internalProd.id,
                              }),
                            }).then(() =>
                              notify.success(
                                'تم حفظ الرابط بنجاح! سيتعرف عليه النظام تلقائياً في الفواتير القادمة.'
                              )
                            );
                            setOcrExtractedProducts((prev: OCRProduct[]) =>
                              prev.map((x: OCRProduct) =>
                                x.id === p.id
                                  ? {
                                      ...x,
                                      matchType: 'alias',
                                      internalId: internalProd.id,
                                      internalName: internalProd.name,
                                    }
                                  : x
                              )
                            );
                          } else {
                            notify.warning('لم يتم العثور على المنتج في المخزن.');
                          }
                        }
                      }}
                      className="absolute top-1/2 -left-6 -translate-y-1/2 bg-indigo-600 hover:bg-indigo-700 text-white rounded p-1 opacity-0 group-hover:opacity-100 transition-opacity shadow-md text-[9px] flex items-center gap-1"
                      title="ربط بمنتج موجود (Alias Mapping)"
                    >
                      <RefreshCw className="w-3 h-3" /> ربط
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Add Manual Row */}
      <div className="p-3 border-t border-slate-100">
        {showAddRow ? (
          <AddRowForm onAdd={handleAddManualRow} onCancel={() => setShowAddRow(false)} />
        ) : (
          <button
            onClick={() => setShowAddRow(true)}
            className="w-full py-2 border-2 border-dashed border-slate-200 rounded-xl text-xs font-bold text-slate-400 hover:text-indigo-600 hover:border-indigo-300 hover:bg-indigo-50/30 transition-all flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" /> إضافة منتج يدوياً
          </button>
        )}
      </div>
    </div>
  );
}

function AddRowForm({
  onAdd,
  onCancel,
}: {
  onAdd: (name: string, qty: number, buy: number, sell: number) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [buy, setBuy] = useState('');
  const [sell, setSell] = useState('');

  return (
    <div className="flex flex-col sm:flex-row items-end gap-2 bg-indigo-50/50 p-3 rounded-xl border border-indigo-200">
      <div className="flex-1 w-full">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">اسم المنتج</label>
        <input
          value={name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:ring-2 focus:ring-indigo-200 outline-none"
          placeholder="مثال: حليب 1 لتر"
        />
      </div>
      <div className="w-20">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">الكمية</label>
        <input
          value={qty}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQty(e.target.value)}
          type="number"
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center focus:ring-2 focus:ring-indigo-200 outline-none"
        />
      </div>
      <div className="w-24">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">سعر الشراء</label>
        <input
          value={buy}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setBuy(e.target.value)}
          type="number"
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center focus:ring-2 focus:ring-indigo-200 outline-none"
        />
      </div>
      <div className="w-24">
        <label className="text-[10px] font-bold text-slate-500 block mb-0.5">سعر البيع</label>
        <input
          value={sell}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSell(e.target.value)}
          type="number"
          className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center focus:ring-2 focus:ring-indigo-200 outline-none"
        />
      </div>
      <div className="flex gap-1.5">
        <button
          onClick={() => {
            if (name && qty && buy && sell) onAdd(name, Number(qty), Number(buy), Number(sell));
          }}
          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors shadow-sm"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-600 rounded-lg text-xs font-bold transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
