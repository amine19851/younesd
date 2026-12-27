/**
 * SuperPOS ESC/POS Hardware Thermal Printing Engine
 *
 * Generates raw ESC/POS binary command streams for thermal receipt printers (80mm & 58mm)
 * with support for text styling, formatted tabular receipts, cash drawer kicks, and paper cuts.
 */

// ── Standard ESC/POS Control Codes ──
export const ESC = 0x1b;
export const GS = 0x1d;
export const FS = 0x1c;
export const LF = 0x0a;

export const ESC_COMMANDS = {
  INIT: [ESC, 0x40], // Initialize printer
  ALIGN_LEFT: [ESC, 0x61, 0x00],
  ALIGN_CENTER: [ESC, 0x61, 0x01],
  ALIGN_RIGHT: [ESC, 0x61, 0x02],
  BOLD_ON: [ESC, 0x45, 0x01],
  BOLD_OFF: [ESC, 0x45, 0x00],
  UNDERLINE_ON: [ESC, 0x2d, 0x01],
  UNDERLINE_OFF: [ESC, 0x2d, 0x00],
  TEXT_SIZE_NORMAL: [GS, 0x21, 0x00],
  TEXT_SIZE_DOUBLE_HEIGHT: [GS, 0x21, 0x01],
  TEXT_SIZE_DOUBLE_WIDTH: [GS, 0x21, 0x10],
  TEXT_SIZE_DOUBLE: [GS, 0x21, 0x11],
  CUT_FULL: [GS, 0x56, 0x00],
  CUT_PARTIAL: [GS, 0x56, 0x01],
  DRAWER_KICK_PIN2: [ESC, 0x70, 0x00, 0x19, 0xfa], // Pin 2, 50ms pulse, 500ms off
  DRAWER_KICK_PIN5: [ESC, 0x70, 0x01, 0x19, 0xfa], // Pin 5, 50ms pulse, 500ms off
};

export type EscposAlignment = 'left' | 'center' | 'right';
export type EscposTextSize = 'normal' | 'double-height' | 'double-width' | 'double';

/**
 * Fluent builder for creating ESC/POS binary buffers.
 */
export class EscposBuilder {
  private buffer: number[] = [];
  private encoder: TextEncoder = new TextEncoder();

  /** Add raw byte array */
  raw(bytes: number[] | Uint8Array): this {
    if (bytes instanceof Uint8Array) {
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b !== undefined) {
          this.buffer.push(b);
        }
      }
    } else {
      this.buffer.push(...bytes);
    }
    return this;
  }

  /** Initialize / reset printer */
  init(): this {
    return this.raw(ESC_COMMANDS.INIT);
  }

  /** Set text alignment */
  align(alignment: EscposAlignment): this {
    switch (alignment) {
      case 'center':
        return this.raw(ESC_COMMANDS.ALIGN_CENTER);
      case 'right':
        return this.raw(ESC_COMMANDS.ALIGN_RIGHT);
      case 'left':
      default:
        return this.raw(ESC_COMMANDS.ALIGN_LEFT);
    }
  }

  /** Toggle bold font */
  bold(enable: boolean = true): this {
    return this.raw(enable ? ESC_COMMANDS.BOLD_ON : ESC_COMMANDS.BOLD_OFF);
  }

  /** Toggle underline */
  underline(enable: boolean = true): this {
    return this.raw(enable ? ESC_COMMANDS.UNDERLINE_ON : ESC_COMMANDS.UNDERLINE_OFF);
  }

  /** Set text size */
  size(textSize: EscposTextSize): this {
    switch (textSize) {
      case 'double-height':
        return this.raw(ESC_COMMANDS.TEXT_SIZE_DOUBLE_HEIGHT);
      case 'double-width':
        return this.raw(ESC_COMMANDS.TEXT_SIZE_DOUBLE_WIDTH);
      case 'double':
        return this.raw(ESC_COMMANDS.TEXT_SIZE_DOUBLE);
      case 'normal':
      default:
        return this.raw(ESC_COMMANDS.TEXT_SIZE_NORMAL);
    }
  }

  /** Append text encoded as UTF-8 bytes */
  text(str: string): this {
    if (!str) return this;
    const bytes = this.encoder.encode(str);
    return this.raw(bytes);
  }

  /** Append text with newline */
  line(str?: string): this {
    if (str) {
      this.text(str);
    }
    this.buffer.push(LF);
    return this;
  }

  /** Feed n lines */
  feed(lines: number = 1): this {
    for (let i = 0; i < Math.max(1, lines); i++) {
      this.buffer.push(LF);
    }
    return this;
  }

  /** Print a horizontal separator rule */
  separator(char: string = '-', cols: number = 48): this {
    const fillChar = char[0] || '-';
    return this.line(fillChar.repeat(cols));
  }

  /** Print a two-column key-value line aligned to both ends (e.g. "Total:       1,500 DZD") */
  keyValue(key: string, value: string, cols: number = 48): this {
    const k = String(key || '');
    const v = String(value || '');
    const spaceNeeded = Math.max(1, cols - (k.length + v.length));
    return this.line(k + ' '.repeat(spaceNeeded) + v);
  }

  /**
   * Print a table row with custom column widths.
   */
  tableRow(columns: { text: string; width: number; align?: 'left' | 'right' | 'center' }[]): this {
    let rowStr = '';
    for (const col of columns) {
      const txt = String(col.text || '');
      const width = col.width;
      if (txt.length >= width) {
        rowStr += txt.slice(0, width);
      } else {
        const padding = width - txt.length;
        if (col.align === 'right') {
          rowStr += ' '.repeat(padding) + txt;
        } else if (col.align === 'center') {
          const padLeft = Math.floor(padding / 2);
          const padRight = padding - padLeft;
          rowStr += ' '.repeat(padLeft) + txt + ' '.repeat(padRight);
        } else {
          rowStr += txt + ' '.repeat(padding);
        }
      }
    }
    return this.line(rowStr);
  }

  /**
   * Print 1-bit monochrome raster image using standard ESC/POS GS v 0 command.
   * width: width in pixels
   * height: height in pixels
   * data: packed 1-bit monochrome pixel bytes (1 = black dot, 0 = white, 8 pixels per byte)
   */
  imageRaster(width: number, height: number, data: Uint8Array | number[]): this {
    const bytesPerLine = Math.ceil(width / 8);
    const xL = bytesPerLine % 256;
    const xH = Math.floor(bytesPerLine / 256);
    const yL = height % 256;
    const yH = Math.floor(height / 256);

    // GS v 0 m xL xH yL yH
    this.raw([GS, 0x76, 0x30, 0x00, xL, xH, yL, yH]);
    this.raw(data);
    return this;
  }

  /**
   * Convert an RGBA image buffer (from Canvas / ImageData) to monochrome raster bitmap
   * and append as an ESC/POS raster image (crystal clear Arabic rendering on any printer).
   */
  fromRgba(
    rgba: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
    threshold: number = 128
  ): this {
    const bytesPerLine = Math.ceil(width / 8);
    const mono = new Uint8Array(bytesPerLine * height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        const r = rgba[offset] ?? 255;
        const g = rgba[offset + 1] ?? 255;
        const b = rgba[offset + 2] ?? 255;
        const a = rgba[offset + 3] ?? 255;

        // Luminance calculation
        const luminance = a < 128 ? 255 : 0.299 * r + 0.587 * g + 0.114 * b;
        if (luminance < threshold) {
          // Black pixel
          const byteIdx = y * bytesPerLine + Math.floor(x / 8);
          const bitIdx = 7 - (x % 8);
          mono[byteIdx] = (mono[byteIdx] ?? 0) | (1 << bitIdx);
        }
      }
    }

    // Band tall raster receipts into <=256px chunks to avoid overflowing thermal printer RAM buffers
    const MAX_SLICE_HEIGHT = 256;
    if (height <= MAX_SLICE_HEIGHT) {
      return this.imageRaster(width, height, mono);
    }
    for (let offsetY = 0; offsetY < height; offsetY += MAX_SLICE_HEIGHT) {
      const sliceHeight = Math.min(MAX_SLICE_HEIGHT, height - offsetY);
      const startByte = offsetY * bytesPerLine;
      const endByte = (offsetY + sliceHeight) * bytesPerLine;
      this.imageRaster(width, sliceHeight, mono.subarray(startByte, endByte));
    }
    return this;
  }

  /** Kick cash drawer open */
  drawerKick(pin: 2 | 5 = 2): this {
    return this.raw(pin === 5 ? ESC_COMMANDS.DRAWER_KICK_PIN5 : ESC_COMMANDS.DRAWER_KICK_PIN2);
  }

  /** Cut paper */
  cut(partial: boolean = false): this {
    this.feed(3); // Feed enough space before cut
    return this.raw(partial ? ESC_COMMANDS.CUT_PARTIAL : ESC_COMMANDS.CUT_FULL);
  }

  /** Get compiled Uint8Array */
  build(): Uint8Array {
    return new Uint8Array(this.buffer);
  }

  /** Convert to Base64 string for transmission via JSON / HTTP */
  toBase64(): string {
    const uint8 = this.build();
    let binary = '';
    for (let i = 0; i < uint8.length; i++) {
      const b = uint8[i];
      if (b !== undefined) {
        binary += String.fromCharCode(b);
      }
    }
    return btoa(binary);
  }

  /** Convert to Hex string */
  toHex(): string {
    const uint8 = this.build();
    return Array.from(uint8)
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
}

// ── Receipt Formatter Types ──

export interface ReceiptItem {
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  barcode?: string;
}

export interface ReceiptPayments {
  cashCents?: number;
  cardCents?: number;
  creditCents?: number;
  changeCents?: number;
}

export interface ReceiptData {
  documentType?: 'sale' | 'return' | 'exchange' | 'voucher_in' | 'voucher_out' | 'debt_payment';
  refundMethod?: 'cash' | 'credit' | 'bank' | 'exchange';
  voucherReason?: string;
  exchangeReturnTotalCents?: number;
  exchangeSaleTotalCents?: number;
  netDiffSignedCents?: number;
  invoiceNumber: string;
  date?: string | Date;
  cashierName?: string;
  customerName?: string;
  customerPhone?: string;
  items: ReceiptItem[];
  subtotalCents?: number;
  discountCents?: number;
  taxCents?: number;
  taxPercent?: number;
  totalCents: number;
  payments?: ReceiptPayments;
  previousDebtCents?: number;
  remainingDebtCents?: number;
  isTrainingMode?: boolean;
}

export interface ReceiptStoreInfo {
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  taxId?: string;
  invoiceFooter?: string;
  currency?: string;
  paperSize?: '58mm' | '80mm' | 'A4';
  autoOpenDrawer?: boolean;
  showLogoOnInvoice?: boolean;
  arabicRasterMode?: boolean;
}

/**
 * Format money in Algerian Dinar from cents
 */
export function formatReceiptMoney(cents: number, currency: string = 'DZD'): string {
  const dinars = (cents / 100).toFixed(2);
  return `${dinars} ${currency}`;
}

/**
 * Build a complete ESC/POS receipt byte stream for a sale.
 */
export function buildReceiptEscpos(receipt: ReceiptData, store: ReceiptStoreInfo = {}): Uint8Array {
  const is58mm = store.paperSize === '58mm';
  const cols = is58mm ? 32 : 48;
  const currency = store.currency || 'DZD';
  const builder = new EscposBuilder();

  // 1. Initialize
  builder.init();

  // 2. Cash Drawer Kick (if configured and cash received)
  const hasCash = (receipt.payments?.cashCents ?? 0) > 0;
  if (store.autoOpenDrawer && hasCash) {
    builder.drawerKick(2);
  }

  // 3. Training Mode Banner (if active)
  if (receipt.isTrainingMode) {
    builder
      .align('center')
      .bold(true)
      .line('*** MODE ENTRAINEMENT / نمط تدريبي ***')
      .line('*** NE PAS PAYER / لا يعتد به ***')
      .bold(false)
      .separator('=', cols);
  }

  // 4. Header: Store Information
  builder.align('center');
  const storeName = store.storeName || 'SuperPOS';
  builder.bold(true).size('double').line(storeName).size('normal').bold(false);

  if (store.storeAddress) {
    builder.line(store.storeAddress);
  }
  if (store.storePhone) {
    builder.line(`Tel: ${store.storePhone}`);
  }
  if (store.taxId) {
    builder.line(`NIF/RC: ${store.taxId}`);
  }

  builder.separator('-', cols);

  if (receipt.documentType === 'return') {
    builder
      .align('center')
      .bold(true)
      .line('وصل إرجاع مبيعات / BON DE RETOUR')
      .bold(false)
      .separator('-', cols);
  } else if (receipt.documentType === 'exchange') {
    builder
      .align('center')
      .bold(true)
      .line("وصل استبدال مبيعات / BON D'ECHANGE")
      .bold(false)
      .separator('-', cols);
  } else if (receipt.documentType === 'voucher_out') {
    builder
      .align('center')
      .bold(true)
      .line('سند صرف نقدي / BON DE SORTIE CAISSE')
      .bold(false)
      .separator('-', cols);
  } else if (receipt.documentType === 'voucher_in') {
    builder
      .align('center')
      .bold(true)
      .line("سند قبض نقدي / BON D'ENTREE CAISSE")
      .bold(false)
      .separator('-', cols);
  } else if (receipt.documentType === 'debt_payment') {
    builder
      .align('center')
      .bold(true)
      .line('وصل تسديد دين زبون / RECU DE REGLEMENT')
      .bold(false)
      .separator('-', cols);
  }

  // 5. Invoice Metadata
  builder.align('left');
  const docLabel =
    receipt.documentType === 'return'
      ? 'Bon Retour / وصل إرجاع:'
      : receipt.documentType === 'exchange'
        ? 'Echange / استبدال:'
        : receipt.documentType === 'voucher_out'
          ? 'Bon Sortie / سند صرف:'
          : receipt.documentType === 'voucher_in'
            ? 'Bon Entree / سند قبض:'
            : receipt.documentType === 'debt_payment'
              ? 'Reglement / تسديد دين:'
              : 'Facture / فاتورة:';
  builder.keyValue(docLabel, receipt.invoiceNumber, cols);

  const saleDate = receipt.date ? new Date(receipt.date) : new Date();
  const dateStr = saleDate.toLocaleString('fr-DZ', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  builder.keyValue('Date / التاريخ:', dateStr, cols);

  if (receipt.cashierName) {
    builder.keyValue('Caissier / البائع:', receipt.cashierName, cols);
  }
  if (receipt.customerName) {
    builder.keyValue('Client / الزبون:', receipt.customerName, cols);
    if (receipt.customerPhone) {
      builder.keyValue('Tel Client:', receipt.customerPhone, cols);
    }
  }

  if (receipt.voucherReason) {
    builder.keyValue('Motif / البيان:', receipt.voucherReason, cols);
  }

  builder.separator('-', cols);

  // 6. Items Table
  builder.align('left');
  if (is58mm) {
    // 32 Columns layout:
    // Item (14) Qty (4) Total (14)
    builder
      .bold(true)
      .tableRow([
        { text: 'Article', width: 14, align: 'left' },
        { text: 'Qt', width: 4, align: 'center' },
        { text: 'Total', width: 14, align: 'right' },
      ])
      .bold(false);
    builder.separator('-', cols);

    for (const item of receipt.items) {
      const name = item.name.length > 14 ? item.name.slice(0, 14) : item.name;
      const totalStr = (item.totalCents / 100).toFixed(2);
      builder.tableRow([
        { text: name, width: 14, align: 'left' },
        { text: String(item.quantity), width: 4, align: 'center' },
        { text: totalStr, width: 14, align: 'right' },
      ]);
      // If name was truncated, print rest on next line
      if (item.name.length > 14) {
        builder.line(' ' + item.name.slice(14, 31));
      }
    }
  } else {
    // 48 Columns layout:
    // Item (20) Qty (6) Price (10) Total (12)
    builder
      .bold(true)
      .tableRow([
        { text: 'Article', width: 20, align: 'left' },
        { text: 'Qte', width: 6, align: 'center' },
        { text: 'Prix', width: 10, align: 'right' },
        { text: 'Total', width: 12, align: 'right' },
      ])
      .bold(false);
    builder.separator('-', cols);

    for (const item of receipt.items) {
      const name = item.name.length > 20 ? item.name.slice(0, 20) : item.name;
      const priceStr = (item.unitPriceCents / 100).toFixed(2);
      const totalStr = (item.totalCents / 100).toFixed(2);
      builder.tableRow([
        { text: name, width: 20, align: 'left' },
        { text: String(item.quantity), width: 6, align: 'center' },
        { text: priceStr, width: 10, align: 'right' },
        { text: totalStr, width: 12, align: 'right' },
      ]);
      if (item.name.length > 20) {
        builder.line(' ' + item.name.slice(20, 47));
      }
    }
  }

  builder.separator('=', cols);

  // 7. Totals, Discounts & Tax
  if (receipt.documentType === 'exchange') {
    if (receipt.exchangeSaleTotalCents !== undefined) {
      builder.keyValue(
        'Total Remplacement / إجمالي البديل:',
        `+${formatReceiptMoney(receipt.exchangeSaleTotalCents, currency)}`,
        cols
      );
    }
    if (receipt.exchangeReturnTotalCents !== undefined) {
      builder.keyValue(
        'Total Retour / إجمالي المرتجع:',
        `-${formatReceiptMoney(receipt.exchangeReturnTotalCents, currency)}`,
        cols
      );
    }
  }
  if (receipt.discountCents && receipt.discountCents > 0) {
    if (receipt.subtotalCents) {
      builder.keyValue('Sous-total:', formatReceiptMoney(receipt.subtotalCents, currency), cols);
    }
    builder.keyValue(
      'Remise / تخفيض:',
      `-${formatReceiptMoney(receipt.discountCents, currency)}`,
      cols
    );
  }
  if (receipt.taxCents && receipt.taxCents > 0) {
    const tvaLabel =
      receipt.taxPercent && receipt.taxPercent > 0
        ? `TVA (${receipt.taxPercent}%):`
        : 'TVA / الضريبة:';
    builder.keyValue(tvaLabel, formatReceiptMoney(receipt.taxCents, currency), cols);
  }

  const isExchangeRefund =
    receipt.documentType === 'exchange' && (receipt.netDiffSignedCents ?? 0) < 0;

  // Total in bold & double height
  const totalLabel =
    receipt.documentType === 'return'
      ? 'TOTAL RETOUR / إجمالي المرتجع:'
      : receipt.documentType === 'exchange'
        ? isExchangeRefund
          ? 'A REMBOURSER / صافي مسترد للزبون:'
          : 'SOLDE NET / الصافي:'
        : receipt.documentType === 'voucher_out'
          ? 'MONTANT SORTIE / مبلغ الصرف:'
          : receipt.documentType === 'voucher_in'
            ? 'MONTANT ENTREE / مبلغ القبض:'
            : receipt.documentType === 'debt_payment'
              ? 'MONTANT VERSE / المبلغ المسدّد:'
              : 'NET A PAYER / المجموع:';
  builder
    .bold(true)
    .size('double-height')
    .keyValue(totalLabel, formatReceiptMoney(receipt.totalCents, currency), cols)
    .size('normal')
    .bold(false);

  // 8. Payment Breakdown
  if (receipt.payments) {
    builder.separator('-', cols);
    const { cashCents = 0, cardCents = 0, creditCents = 0, changeCents = 0 } = receipt.payments;
    const isRefundOutflow = receipt.documentType === 'return' || isExchangeRefund;

    if (cashCents > 0) {
      builder.keyValue(
        isRefundOutflow ? 'Rembourse Especes / رد نقدي:' : 'Especes / نقداً:',
        formatReceiptMoney(cashCents, currency),
        cols
      );
    }
    if (cardCents > 0) {
      builder.keyValue(
        isRefundOutflow ? 'Rembourse Carte / رد بنكي:' : 'Carte / بطاقة:',
        formatReceiptMoney(cardCents, currency),
        cols
      );
    }
    if (creditCents > 0) {
      builder.keyValue(
        isRefundOutflow ? 'Avoir Client / رصيد الزبون:' : 'Credit / آجل:',
        formatReceiptMoney(creditCents, currency),
        cols
      );
    }
    if (changeCents > 0) {
      builder.keyValue('Rendu / الباقي:', formatReceiptMoney(changeCents, currency), cols);
    }
    if (receipt.remainingDebtCents !== undefined && receipt.remainingDebtCents > 0) {
      builder.separator('.', cols);
      builder
        .bold(true)
        .keyValue(
          'Solde Dette / مجموع الدين:',
          formatReceiptMoney(receipt.remainingDebtCents, currency),
          cols
        )
        .bold(false);
    }
  }

  // 9. Footer Note & Greetings
  builder.separator('-', cols);
  builder.align('center');

  if (store.invoiceFooter) {
    builder.line(store.invoiceFooter);
  }
  builder.bold(true).line('Merci de votre visite! / شكراً لزيارتكم').bold(false);

  // 10. Cut Paper
  builder.cut(false);

  return builder.build();
}
