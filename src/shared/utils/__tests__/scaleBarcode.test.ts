import { describe, it, expect } from 'vitest';
import {
  calculateEan13Checksum,
  validateEan13Checksum,
  parseBarcodeOrScale,
} from '../scaleBarcode';
import type { Product } from '../../types';

describe('scaleBarcode - EAN-13 Checksum and Variable Scale Parser', () => {
  describe('calculateEan13Checksum', () => {
    it('calculates correct check digit for standard EAN-13 codes', () => {
      // 400638133393 -> checksum is 1 (Full: 4006381333931)
      expect(calculateEan13Checksum('400638133393')).toBe(1);

      // 210012300500 -> 6 + 8*3 = 30 -> checksum is 0 (Full: 2100123005000)
      expect(calculateEan13Checksum('210012300500')).toBe(0);

      // 200045601200 -> 2+0+4+6+1+0 = 13, 0+0+5+0+2+0 = 7*3 = 21 -> 13+21 = 34 -> (10 - 4) = 6
      expect(calculateEan13Checksum('200045601200')).toBe(6);
    });

    it('returns -1 for invalid or short codes', () => {
      expect(calculateEan13Checksum('12345')).toBe(-1);
      expect(calculateEan13Checksum('12345678901')).toBe(-1);
      expect(calculateEan13Checksum('12345678901A')).toBe(-1);
    });
  });

  describe('validateEan13Checksum', () => {
    it('validates genuine EAN-13 codes correctly', () => {
      expect(validateEan13Checksum('4006381333931')).toBe(true);
      expect(validateEan13Checksum('2100123005000')).toBe(true);
      expect(validateEan13Checksum('2000456012006')).toBe(true);
    });

    it('rejects tampered or corrupt EAN-13 check digits', () => {
      expect(validateEan13Checksum('4006381333932')).toBe(false);
      expect(validateEan13Checksum('2100123005008')).toBe(false); // wrong check digit
      expect(validateEan13Checksum('')).toBe(false);
      expect(validateEan13Checksum('123')).toBe(false);
      expect(validateEan13Checksum('abcdefghijklm')).toBe(false);
    });
  });

  describe('parseBarcodeOrScale with options', () => {
    const dummyProduct: Product = {
      id: 'prod-cheese',
      barcode: '00123',
      name: 'جبن شيدر بالميزان',
      buyPrice: 800,
      sellPrice: 1200,
      minStock: 5,
      shopStock: 50,
      warehouseStock: 0,
      category: 'أجبان',
    };

    const dummyPriceProduct: Product = {
      id: 'prod-meat',
      barcode: '00456',
      name: 'لحم بقري طازج',
      buyPrice: 1500,
      sellPrice: 2000,
      minStock: 5,
      shopStock: 30,
      warehouseStock: 0,
      category: 'لحوم',
    };

    const regularProduct: Product = {
      id: 'prod-water',
      barcode: '6131234567890',
      name: 'ماء معدني',
      buyPrice: 25,
      sellPrice: 35,
      minStock: 10,
      shopStock: 100,
      warehouseStock: 0,
      category: 'مشروبات',
    };

    const prods = [dummyProduct, dummyPriceProduct, regularProduct];

    it('matches regular products directly by barcode without scale parsing', () => {
      const res = parseBarcodeOrScale('6131234567890', prods);
      expect(res).toEqual({
        product: regularProduct,
        qty: 1,
        isScale: false,
      });
    });

    it('parses embedded weight (500 grams = 0.500 kg)', () => {
      const res = parseBarcodeOrScale('2100123005000', prods);
      expect(res).toEqual({
        product: dummyProduct,
        qty: 0.5,
        isScale: true,
      });
    });

    it('parses embedded price barcode (prefix 22, 500 DZD total)', () => {
      const res = parseBarcodeOrScale('2200123005000', prods);
      expect(res).toEqual({
        product: dummyProduct,
        qty: Number((500 / 1200).toFixed(3)),
        isScale: true,
        totalPrice: 500,
      });
    });

    it('strictly rejects invalid checksum when validateChecksum is true', () => {
      // 2100123005008 has invalid check digit 8 (expected 0)
      const resWithValidation = parseBarcodeOrScale('2100123005008', prods, {
        validateChecksum: true,
      });
      expect(resWithValidation).toBeNull();

      // With validateChecksum: false (or omitted), it permits legacy or non-strict scales
      const resPermissive = parseBarcodeOrScale('2100123005008', prods, {
        validateChecksum: false,
      });
      expect(resPermissive).not.toBeNull();
      expect(resPermissive?.qty).toBe(0.5);
    });

    it('supports custom weight and price prefixes in options', () => {
      const customPrefixBarcode = '2800123007500'; // prefix 28
      const res = parseBarcodeOrScale(customPrefixBarcode, prods, {
        weightPrefixes: ['28'],
      });
      expect(res).not.toBeNull();
      expect(res?.qty).toBe(0.75);
    });

    it('resolves wholesaleBarcode as pack quantity with wholesale tier when unitsPerPack > 1', () => {
      const milk: Product = {
        id: 'prod-milk',
        barcode: '6130001001',
        wholesaleBarcode: '6130001001-C6',
        wholesalePrice: 95,
        unitsPerPack: 6,
        name: 'حليب 1 لتر',
        buyPrice: 80,
        sellPrice: 110,
        minStock: 5,
        shopStock: 120,
        warehouseStock: 0,
        category: 'ألبان',
      };
      const res = parseBarcodeOrScale('6130001001-C6', [milk, regularProduct]);
      expect(res).toEqual({
        product: milk,
        qty: 6,
        isScale: false,
        matchedTier: 'wholesale',
        isWholesale: true,
        packUnits: 6,
        packLabel: 'كرتون ×6',
        packBarcode: '6130001001-C6',
      });
    });

    it('resolves custom metadata.packTiers with tier unit price', () => {
      const juice: Product = {
        id: 'prod-juice',
        barcode: '6130002001',
        name: 'عصير طبيعي',
        buyPrice: 40,
        sellPrice: 60,
        minStock: 5,
        shopStock: 100,
        warehouseStock: 0,
        category: 'مشروبات',
        metadata: {
          packTiers: [
            { barcode: '6130002006', label: 'ربطة 6', units: 6, unitPrice: 55 },
            { barcode: '6130002024', label: 'كرتون 24', units: 24, unitPrice: 50 },
          ],
        },
      };
      const resPack6 = parseBarcodeOrScale('6130002006', [juice]);
      expect(resPack6).toEqual({
        product: juice,
        qty: 6,
        isScale: false,
        matchedTier: 'pack',
        packLabel: 'ربطة 6',
        packUnits: 6,
        packBarcode: '6130002006',
        customPrice: 55,
      });

      const resPrimary = parseBarcodeOrScale('6130002001', [juice]);
      expect(resPrimary).toEqual({ product: juice, qty: 1, isScale: false });
    });

    it('prefers sellPriceCents over legacy sellPrice and clamps sub-gram price barcode weight to 0.001 instead of 0 or 1', () => {
      const staleLegacyProduct: Product = {
        id: 'prod-scale-cents',
        barcode: '00777',
        name: 'زعفران بالميزان',
        buyPrice: 2000,
        sellPrice: 10, // stale legacy dinars
        sellPriceCents: 250000, // authoritative 2500 DZD/kg
        minStock: 1,
        shopStock: 5,
        warehouseStock: 0,
        category: 'توابل',
      };

      // 1 DZD at 2500 DZD/kg -> 0.0004 kg -> clamped up to minimum 0.001 kg (not 0 and not 1 kg)
      const tiny = parseBarcodeOrScale('2200777000010', [staleLegacyProduct]);
      expect(tiny).toEqual({
        product: staleLegacyProduct,
        qty: 0.001,
        isScale: true,
        totalPrice: 1,
      });

      // 1000 DZD at 2500 DZD/kg -> 0.400 kg (if legacy sellPrice=10 had been used, qty would be 100!)
      const normal = parseBarcodeOrScale('2200777010000', [staleLegacyProduct]);
      expect(normal?.qty).toBe(0.4);
      expect(normal?.totalPrice).toBe(1000);
    });
  });
});
