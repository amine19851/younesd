import type { Product } from '../../../../shared/types';
import type { Supplier } from '../../../../data/procurementTypes';
import { lineTotal as calcLineTotal, addMoney, toCents } from '../../../../core/financial/money';

export interface OCRProduct {
  id: string | number;
  name: string;
  barcode: string;
  buyPrice: number;
  sellPrice: number;
  qty: number;
  unit: string;
  status: 'new' | 'update' | 'match' | 'إضافة يدوية';
  category: string;
  margin: string;
  isSelected?: boolean;
  isNew?: boolean;
  confidence: number;
  oldBuyPrice?: number;
  priceIncreased?: boolean;
  verified?: boolean;
  matchType?: 'exact' | 'fuzzy' | 'new' | 'alias';
  internalId?: string | number;
  internalName?: string;
  isMathCorrected?: boolean;
  convertedQty?: number;
  expiryDate?: string;
}

export interface QueueItem {
  id: string;
  name: string;
  status: 'pending' | 'processing' | 'done' | 'error';
  file?: File;
  imageUrl?: string;
  error?: string;
}

export interface InvoiceMeta {
  invoiceNumber: string;
  invoiceDate: string;
  subtotal: number;
  tva: number;
  totalTTC: number;
  supplierName?: string;
  itemsSumMismatch?: boolean;
  totalMismatch?: boolean;
  totalCalculatedItems?: number;
}

export type EnhanceMode = 'none' | 'grayscale' | 'highContrast' | 'binarize';

export function preprocessImage(file: File, mode: EnhanceMode): Promise<string> {
  return new Promise((resolve, reject) => {
    if (mode === 'none') {
      resolve(URL.createObjectURL(file));
      return;
    }
    const img = new window.Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(img.src);

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i] ?? 0;
        const g = data[i + 1] ?? 0;
        const b = data[i + 2] ?? 0;
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;

        if (mode === 'grayscale') {
          data[i] = data[i + 1] = data[i + 2] = gray;
        } else if (mode === 'highContrast') {
          const factor = (259 * (128 + 255)) / (255 * (259 - 128));
          const newGray = factor * (gray - 128) + 128;
          data[i] = data[i + 1] = data[i + 2] = newGray;
        } else if (mode === 'binarize') {
          const threshold = 128;
          const val = gray > threshold ? 255 : 0;
          data[i] = data[i + 1] = data[i + 2] = val;
        }
      }
      ctx.putImageData(imageData, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = reject;
  });
}

function calculateStringDistance(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 100;

  const nameLower = a.toLowerCase();
  const spName = b.toLowerCase();
  if (nameLower.includes(spName) || spName.includes(nameLower)) return 90;

  const words1 = nameLower.split(/\s+/).filter((w: string) => w.length > 2);
  const words2 = spName.split(/\s+/).filter((w: string) => w.length > 2);

  const overlap = words1.filter((w: string) => words2.includes(w));
  if (words1.length > 0 && overlap.length === words1.length) return 85;
  if (words2.length > 0 && overlap.length === words2.length) return 85;
  if (overlap.length > 0) return 60 + overlap.length * 5;

  return 0;
}

export function parseInvoiceText(rawText: string, products: Product[], suppliers: Supplier[]) {
  const extractedProducts: OCRProduct[] = [];
  const lines = rawText
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  let detectedSupplier: { name: string; nif: string; isVerified: boolean } | null = null;
  const meta: InvoiceMeta = {
    invoiceNumber: '',
    invoiceDate: '',
    subtotal: 0,
    tva: 0,
    totalTTC: 0,
  };

  let totalCalculatedItems = 0;

  // Metadata Regex

  const invoiceNumRegex = /(?:facture|فاتورة|رقم|n°|nº|n°:|inv)\s*[:#-]?\s*([a-zA-Z0-9-/]+)/i;

  const dateRegex =
    /(?:date|تاريخ)\s*[:-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})/i;

  // eslint-disable-next-line no-useless-escape
  const tvaRegex = /(?:tva|ضريبة|t\.v\.a)\s*(?:19%|9%)?\s*[:-]?\s*(\d+[\.,]?\d*)/i;

  // eslint-disable-next-line no-useless-escape
  const ttcRegex = /(?:ttc|net a payer|المجموع|صافي الدفع|total)\s*[:-]?\s*(\d+[\.,]?\d*)/i;

  // eslint-disable-next-line no-useless-escape
  const subtotalRegex = /(?:ht|total ht|المجموع الصافي)\s*[:-]?\s*(\d+[\.,]?\d*)/i;

  let inTableSection = false;

  lines.forEach((line, index) => {
    const lowerLine = line.toLowerCase();

    // Find Supplier
    if (!detectedSupplier && index < 15) {
      const match = suppliers.find(s => lowerLine.includes(s.name.toLowerCase()));
      if (match)
        detectedSupplier = {
          name: match.name,
          nif: ('nif' in match ? (match as typeof match & { nif?: string }).nif : '') || '',
          isVerified: true,
        };
    }

    if (!meta.invoiceNumber) {
      const m = line.match(invoiceNumRegex);
      if (m && m[1] && m[1].length > 3) meta.invoiceNumber = m[1];
    }
    if (!meta.invoiceDate) {
      const m = line.match(dateRegex);
      if (m && m[1]) meta.invoiceDate = m[1].replace(/\//g, '-');
    }
    if (!meta.tva) {
      const m = line.match(tvaRegex);
      if (m && m[1]) meta.tva = parseFloat(m[1].replace(',', '.'));
    }
    if (!meta.totalTTC) {
      const m = line.match(ttcRegex);
      if (m && m[1]) meta.totalTTC = parseFloat(m[1].replace(',', '.'));
    }
    if (!meta.subtotal) {
      const m = line.match(subtotalRegex);
      if (m && m[1]) meta.subtotal = parseFloat(m[1].replace(',', '.'));
    }

    if (
      lowerLine.includes('qte') ||
      lowerLine.includes('qty') ||
      lowerLine.includes('كمية') ||
      lowerLine.includes('designation') ||
      lowerLine.includes('البيان')
    ) {
      inTableSection = true;
      return;
    }

    if (
      lowerLine.includes('total ht') ||
      lowerLine.includes('المجموع') ||
      lowerLine.includes('ttc')
    ) {
      inTableSection = false;
    }

    if (inTableSection) {
      // eslint-disable-next-line no-useless-escape
      const numberRegex = /(\d+[\.,]?\d*)/g;
      const numbers = line.match(numberRegex);

      const name = line
        .replace(numberRegex, ' ')
        .replace(/[|/\\:;\-[\](){}«»"]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (name.length > 3 && numbers && numbers.length >= 2) {
        const parsedNumbers = numbers.map(n => parseFloat(n.replace(',', '.')));

        let qty = 1;

        let price = 0;

        let lineTotal = 0;

        const first = parsedNumbers[0] ?? 0;
        const second = parsedNumbers[1] ?? 0;
        const third = parsedNumbers[2] ?? 0;

        if (parsedNumbers.length >= 3) {
          qty = first;
          price = second;
          lineTotal = third;

          if (Math.abs(calcLineTotal(price, qty) - lineTotal) > 1) {
            const possiblePrice = first !== 0 ? third / first : second;
            if (Math.abs(possiblePrice - second) < 1) price = second;
          }
        } else {
          qty = first;
          price = second;
          lineTotal = calcLineTotal(price, qty);
        }

        totalCalculatedItems = addMoney(totalCalculatedItems, lineTotal);

        const sellPrice = Math.ceil(price * 1.25);
        let confidence = 90;
        let isNew = true;
        let priceIncreased = false;
        let oldBuyPrice = 0;
        let matchType: 'exact' | 'fuzzy' | 'new' | 'alias' = 'new';
        let internalId = undefined;
        let internalName = undefined;

        let bestMatch = products.find(p => p.name.toLowerCase() === name.toLowerCase());

        if (bestMatch) {
          confidence = 100;
          matchType = 'exact';
        } else {
          let highestScore = 0;
          for (const sp of products) {
            const score = calculateStringDistance(name, sp.name);
            if (score > highestScore) {
              highestScore = score;
              bestMatch = sp;
            }
          }
          if (highestScore > 80 && bestMatch) {
            confidence = highestScore;
            matchType = 'fuzzy';
          }
        }

        if (bestMatch && (matchType === 'exact' || matchType === 'fuzzy')) {
          isNew = false;
          internalId = bestMatch.id;
          internalName = bestMatch.name;
          if (price > bestMatch.buyPrice) {
            priceIncreased = true;
            oldBuyPrice = bestMatch.buyPrice;
          }
        }

        extractedProducts.push({
          id: extractedProducts.length + 1,
          name: name,
          barcode: bestMatch?.barcode || '',
          buyPrice: price,
          sellPrice: bestMatch?.sellPrice || sellPrice,
          margin: bestMatch
            ? (
                ((toCents(bestMatch.sellPrice) - toCents(price)) / toCents(bestMatch.sellPrice)) *
                100
              ).toFixed(1) + '%'
            : '25%',
          qty: qty,
          unit: 'وحدة',
          status: isNew ? 'new' : 'match',
          category: bestMatch?.category || 'عام',
          isNew,
          confidence,
          oldBuyPrice,
          priceIncreased,
          verified: confidence >= 90,
          matchType,
          internalId,
          internalName,
          isSelected: true,
        });
      }
    }
  });

  if (meta.totalTTC === 0) meta.totalTTC = addMoney(meta.subtotal, meta.tva);

  meta.totalCalculatedItems = totalCalculatedItems;
  if (meta.subtotal > 0 && Math.abs(totalCalculatedItems - meta.subtotal) > 5)
    meta.itemsSumMismatch = true;
  if (
    meta.totalTTC > 0 &&
    meta.subtotal > 0 &&
    Math.abs(meta.totalTTC - addMoney(meta.subtotal, meta.tva)) > 5
  )
    meta.totalMismatch = true;

  return { products: extractedProducts, supplier: detectedSupplier, meta, rawLines: lines };
}
