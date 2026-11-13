import { describe, it, expect } from 'vitest';
import {
  EscposBuilder,
  ESC_COMMANDS,
  buildReceiptEscpos,
  formatReceiptMoney,
  type ReceiptData,
  type ReceiptStoreInfo,
} from '../escpos';

describe('EscposBuilder', () => {
  it('initializes with ESC @ command', () => {
    const builder = new EscposBuilder();
    builder.init();
    const bytes = builder.build();
    expect(Array.from(bytes)).toEqual(ESC_COMMANDS.INIT);
  });

  it('sets text alignments correctly', () => {
    const left = new EscposBuilder().align('left').build();
    const center = new EscposBuilder().align('center').build();
    const right = new EscposBuilder().align('right').build();

    expect(Array.from(left)).toEqual(ESC_COMMANDS.ALIGN_LEFT);
    expect(Array.from(center)).toEqual(ESC_COMMANDS.ALIGN_CENTER);
    expect(Array.from(right)).toEqual(ESC_COMMANDS.ALIGN_RIGHT);
  });

  it('toggles bold and underline', () => {
    const boldOn = new EscposBuilder().bold(true).build();
    const boldOff = new EscposBuilder().bold(false).build();
    expect(Array.from(boldOn)).toEqual(ESC_COMMANDS.BOLD_ON);
    expect(Array.from(boldOff)).toEqual(ESC_COMMANDS.BOLD_OFF);

    const underOn = new EscposBuilder().underline(true).build();
    const underOff = new EscposBuilder().underline(false).build();
    expect(Array.from(underOn)).toEqual(ESC_COMMANDS.UNDERLINE_ON);
    expect(Array.from(underOff)).toEqual(ESC_COMMANDS.UNDERLINE_OFF);
  });

  it('sets text sizes properly', () => {
    const normal = new EscposBuilder().size('normal').build();
    const dHeight = new EscposBuilder().size('double-height').build();
    const dWidth = new EscposBuilder().size('double-width').build();
    const dBoth = new EscposBuilder().size('double').build();

    expect(Array.from(normal)).toEqual(ESC_COMMANDS.TEXT_SIZE_NORMAL);
    expect(Array.from(dHeight)).toEqual(ESC_COMMANDS.TEXT_SIZE_DOUBLE_HEIGHT);
    expect(Array.from(dWidth)).toEqual(ESC_COMMANDS.TEXT_SIZE_DOUBLE_WIDTH);
    expect(Array.from(dBoth)).toEqual(ESC_COMMANDS.TEXT_SIZE_DOUBLE);
  });

  it('appends text and lines', () => {
    const builder = new EscposBuilder();
    builder.text('Hello').line(' World');
    const bytes = builder.build();
    const decoder = new TextDecoder();
    expect(decoder.decode(bytes)).toContain('Hello');
    expect(decoder.decode(bytes)).toContain(' World\n');
  });

  it('generates separator lines with specified length and character', () => {
    const builder = new EscposBuilder().separator('*', 10);
    const text = new TextDecoder().decode(builder.build());
    expect(text).toBe('**********\n');
  });

  it('formats key-value lines aligned to edges', () => {
    const builder = new EscposBuilder().keyValue('Total', '100 DZD', 20);
    const text = new TextDecoder().decode(builder.build());
    expect(text.trim()).toBe('Total        100 DZD');
    expect(text.length).toBe(21); // 20 chars + \n
  });

  it('formats multi-column table rows', () => {
    const builder = new EscposBuilder().tableRow([
      { text: 'Item', width: 10, align: 'left' },
      { text: '1', width: 4, align: 'center' },
      { text: '500', width: 6, align: 'right' },
    ]);
    const text = new TextDecoder().decode(builder.build());
    expect(text).toBe('Item       1     500\n');
  });

  it('generates cash drawer kick commands', () => {
    const pin2 = new EscposBuilder().drawerKick(2).build();
    expect(Array.from(pin2)).toEqual(ESC_COMMANDS.DRAWER_KICK_PIN2);

    const pin5 = new EscposBuilder().drawerKick(5).build();
    expect(Array.from(pin5)).toEqual(ESC_COMMANDS.DRAWER_KICK_PIN5);
  });

  it('generates paper cut commands', () => {
    const fullCut = new EscposBuilder().cut(false).build();
    expect(Array.from(fullCut).slice(-ESC_COMMANDS.CUT_FULL.length)).toEqual(ESC_COMMANDS.CUT_FULL);

    const partialCut = new EscposBuilder().cut(true).build();
    expect(Array.from(partialCut).slice(-ESC_COMMANDS.CUT_PARTIAL.length)).toEqual(
      ESC_COMMANDS.CUT_PARTIAL
    );
  });

  it('encodes correctly to Base64 and Hex', () => {
    const builder = new EscposBuilder().init().text('OK');
    const b64 = builder.toBase64();
    const hex = builder.toHex();

    expect(typeof b64).toBe('string');
    expect(b64.length).toBeGreaterThan(0);
    expect(typeof hex).toBe('string');
    expect(hex.startsWith('1b40')).toBe(true); // 1b 40 is ESC @
  });

  it('generates GS v 0 raster bit image commands for graphics and Arabic canvas', () => {
    const builder = new EscposBuilder();
    // 8x2 pixels image, 1 byte per row -> 2 bytes total
    const sampleMono = new Uint8Array([0b10101010, 0b01010101]);
    builder.imageRaster(8, 2, sampleMono);

    const bytes = Array.from(builder.build());
    // GS v 0 0 xL xH yL yH -> [0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x02, 0x00]
    expect(bytes.slice(0, 8)).toEqual([0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x02, 0x00]);
    expect(bytes.slice(8)).toEqual([0b10101010, 0b01010101]);
  });

  it('converts RGBA buffer to monochrome raster image', () => {
    const builder = new EscposBuilder();
    // 8x1 image: 4 black pixels (0,0,0,255) followed by 4 white pixels (255,255,255,255)
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255,
      255, 255, 255, 255, 255, 255, 255, 255, 255,
    ]);

    builder.fromRgba(rgba, 8, 1);
    const bytes = Array.from(builder.build());
    // GS v 0 0 xL xH yL yH -> [0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x01, 0x00]
    expect(bytes.slice(0, 8)).toEqual([0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x01, 0x00]);
    // 4 black bits (1111) + 4 white bits (0000) = 0xf0 = 240
    expect(bytes[8]).toBe(0b11110000);
  });
});

describe('buildReceiptEscpos', () => {
  const sampleReceipt: ReceiptData = {
    invoiceNumber: 'DOC-SALE-12345',
    date: '2026-09-08T18:00:00.000Z',
    cashierName: 'Younes Cashier',
    customerName: 'Karim Client',
    customerPhone: '0555123456',
    items: [
      {
        name: 'Lait Candia 1L',
        quantity: 2,
        unitPriceCents: 12500,
        totalCents: 25000,
      },
      {
        name: 'Pain Baguette Frais',
        quantity: 3,
        unitPriceCents: 1500,
        totalCents: 4500,
      },
    ],
    subtotalCents: 30000,
    discountCents: 500,
    totalCents: 29500,
    payments: {
      cashCents: 30000,
      cardCents: 0,
      changeCents: 500,
    },
    isTrainingMode: false,
  };

  const sampleStore: ReceiptStoreInfo = {
    storeName: 'SuperPOS Express',
    storeAddress: '123 Rue de la Liberté, Alger',
    storePhone: '021-99-88-77',
    taxId: 'RC-16/00-1234567B19',
    invoiceFooter: 'Merci pour votre confiance!',
    currency: 'DZD',
    paperSize: '80mm',
    autoOpenDrawer: true,
  };

  it('formats Algerian dinar correctly', () => {
    expect(formatReceiptMoney(25000, 'DZD')).toBe('250.00 DZD');
    expect(formatReceiptMoney(1500, 'DA')).toBe('15.00 DA');
  });

  it('builds full 80mm receipt with header, items, totals and drawer kick', () => {
    const bytes = buildReceiptEscpos(sampleReceipt, sampleStore);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(100);

    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('SuperPOS Express');
    expect(text).toContain('123 Rue de la Liberté');
    expect(text).toContain('DOC-SALE-12345');
    expect(text).toContain('Younes Cashier');
    expect(text).toContain('Karim Client');
    expect(text).toContain('Lait Candia 1L');
    expect(text).toContain('Pain Baguette Frais');
    expect(text).toContain('295.00 DZD');
    expect(text).toContain('Merci pour votre confiance!');

    // Drawer kick pulse should be included
    const hex = Array.from(bytes)
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
    expect(hex).toContain('1b700019fa');
  });

  it('builds 58mm compact receipt', () => {
    const bytes = buildReceiptEscpos(sampleReceipt, {
      ...sampleStore,
      paperSize: '58mm',
      autoOpenDrawer: false,
    });
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('SuperPOS Express');
    expect(text).toContain('DOC-SALE-12345');
    expect(text).toContain('295.00 DZD');
  });

  it('includes training mode banner when isTrainingMode is true', () => {
    const bytes = buildReceiptEscpos({ ...sampleReceipt, isTrainingMode: true }, sampleStore);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('MODE ENTRAINEMENT');
    expect(text).toContain('NE PAS PAYER');
  });

  it('includes customer remaining debt when provided', () => {
    const bytes = buildReceiptEscpos(
      {
        ...sampleReceipt,
        remainingDebtCents: 150000,
      },
      sampleStore
    );
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('Solde Dette');
    expect(text).toContain('1500.00 DZD');
  });
});
