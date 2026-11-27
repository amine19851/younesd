import type * as XLSXType from '@e965/xlsx';
import { formatDZD, num } from '../../../shared/utils/format';
import type { TopProducts, Valuation, Movements, LowStockItem } from '../../../schemas/reports';
import { getAlgiersYMD } from './algiersDateRanges';

export interface ReportData {
  summary?: {
    revenue: number;
    transactions: number;
    grossProfit?: number;
    netProfit?: number;
    expenses?: number;
    returnsTotal?: number;
  };
  topProducts?: TopProducts['items'];
  movements?: Movements['movements'];
  valuation?: Valuation;
  lowStock?: LowStockItem[];
}

/**
 * Sanitizes Excel cell values against OWASP Formula Injection (=, +, -, @, \t, \r, \n, |).
 * Finite numbers remain numeric so Excel sums/formatting work natively.
 */
export function sanitizeExcelCell(val: unknown): string | number {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  const str = String(val);
  if (/^\s*[=+\-@\t\r\n|]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function sanitizeSheetRows(rows: unknown[][]): (string | number)[][] {
  return rows.map(row => row.map(sanitizeExcelCell));
}

export const exportToExcel = async (data: ReportData, dateRange: string) => {
  const XLSX = await import('@e965/xlsx');
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const applySheetCols = (ws: XLSXType.WorkSheet, widths: number[]) => {
    ws['!cols'] = widths.map(wch => ({ wch }));
  };

  const summaryData: unknown[][] = [
    ['تقرير المبيعات والنشاط التحليلي', `الفترة المحددة: ${dateRange}`],
    [],
    ['إجمالي الإيرادات (د.ج)', data.summary ? data.summary.revenue : 0],
    ['عدد المعاملات', data.summary ? data.summary.transactions : 0],
    [
      'مجمل الربح (د.ج)',
      data.summary && data.summary.grossProfit != null ? data.summary.grossProfit : 0,
    ],
    [
      'المصاريف التشغيلية (د.ج)',
      data.summary && data.summary.expenses != null ? data.summary.expenses : 0,
    ],
    [
      'صافي الربح بعد المصاريف (د.ج)',
      data.summary && data.summary.netProfit != null ? data.summary.netProfit : 0,
    ],
    [
      'إجمالي المرتجعات (د.ج)',
      data.summary && data.summary.returnsTotal != null ? data.summary.returnsTotal : 0,
    ],
    [],
    ['المنتجات الأكثر مبيعاً'],
    ['الترتيب', 'المنتج', 'الكمية المباعة', 'الإيرادات (د.ج)', 'الربح (د.ج)'],
  ];

  if (data.topProducts) {
    data.topProducts.forEach((p, i) => {
      summaryData.push([i + 1, p.name, p.qty, p.revenue, p.profit]);
    });
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(sanitizeSheetRows(summaryData));
  applySheetCols(wsSummary, [34, 30, 16, 18, 18]);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'ملخص المبيعات');

  if (data.movements && data.movements.length > 0) {
    const movementsData: unknown[][] = [['حركة المخزون'], ['التاريخ', 'المنتج', 'التغير']];
    data.movements.forEach(m => {
      movementsData.push([m.posting_date, m.productName || 'غير معروف', Number(m.qty_change || 0)]);
    });
    const wsMovements = XLSX.utils.aoa_to_sheet(sanitizeSheetRows(movementsData));
    applySheetCols(wsMovements, [22, 32, 14]);
    XLSX.utils.book_append_sheet(wb, wsMovements, 'حركة المخزون');
  }

  if (data.valuation && data.valuation.byCategory) {
    const valuationData: unknown[][] = [
      ['تقييم المخزون'],
      ['إجمالي قيمة المخزون (د.ج)', data.valuation.totalValue],
      [],
      ['حسب التصنيف'],
      ['التصنيف', 'الكمية', 'القيمة (د.ج)'],
    ];
    Object.entries(data.valuation.byCategory).forEach(([cat, stats]) => {
      valuationData.push([cat, stats.qty, stats.value]);
    });
    const wsValuation = XLSX.utils.aoa_to_sheet(sanitizeSheetRows(valuationData));
    applySheetCols(wsValuation, [28, 16, 20]);
    XLSX.utils.book_append_sheet(wb, wsValuation, 'تقييم المخزون');
  }

  if (data.lowStock && data.lowStock.length > 0) {
    const lowStockData: unknown[][] = [
      ['كشف نواقص المخزون وأوامر التوريد'],
      [],
      [
        '#',
        'المنتج',
        'الباركود',
        'الفئة',
        'المتجر',
        'المخزن',
        'الرصيد الكلي',
        'الحد الأدنى',
        'العجز المطلوب',
      ],
    ];
    data.lowStock.forEach((item, i) => {
      const total = item.totalStock ?? item.shopStock + item.warehouseStock;
      const min = item.minStock || 10;
      const deficit = Math.max(0, min - total);
      lowStockData.push([
        i + 1,
        item.name,
        item.barcode || '—',
        item.category || 'عام',
        item.shopStock,
        item.warehouseStock,
        total,
        min,
        deficit,
      ]);
    });
    const wsLowStock = XLSX.utils.aoa_to_sheet(sanitizeSheetRows(lowStockData));
    applySheetCols(wsLowStock, [6, 28, 18, 18, 12, 12, 14, 14, 14]);
    XLSX.utils.book_append_sheet(wb, wsLowStock, 'نواقص المخزون');
  }

  const safeFilename = dateRange.replace(/[/\\?%*:|"<>]/g, '_');
  XLSX.writeFile(wb, `SuperPOS_Report_${safeFilename}.xlsx`);
};

const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN = 64;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM_LIMIT = PAGE_H - MARGIN - 48;
const ARABIC_FONT = '"Cairo", "Tajawal", "Segoe UI", "Tahoma", "Arial", sans-serif';

interface PdfTableColumn {
  label: string;
  widthRatio: number;
  align?: 'right' | 'center' | 'left';
}

function createA4Canvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  return canvas;
}

function truncateToFit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return `${truncated}…`;
}

/**
 * Renders an authentic RTL Arabic report onto high-DPI A4 HTML5 canvases so every
 * Arabic glyph, number, and table column shapes natively via the browser engine,
 * then embeds each page cleanly into jsPDF without Helvetica Mojibake.
 */
export function renderArabicReportCanvases(
  data: ReportData,
  dateRange: string
): HTMLCanvasElement[] {
  if (typeof document === 'undefined') return [];

  const firstCanvas = createA4Canvas();
  const firstCtx = firstCanvas.getContext('2d');
  if (!firstCtx) return [];

  const pages: HTMLCanvasElement[] = [firstCanvas];
  let ctx: CanvasRenderingContext2D = firstCtx;
  let y = MARGIN;

  const initPage = (pageCtx: CanvasRenderingContext2D) => {
    pageCtx.fillStyle = '#ffffff';
    pageCtx.fillRect(0, 0, PAGE_W, PAGE_H);
    pageCtx.direction = 'rtl';
    pageCtx.textBaseline = 'middle';
  };

  const newPage = () => {
    const nextCanvas = createA4Canvas();
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) return;
    pages.push(nextCanvas);
    ctx = nextCtx;
    initPage(ctx);
    y = MARGIN;
  };

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > BOTTOM_LIMIT) {
      newPage();
    }
  };

  initPage(ctx);

  // Header Banner
  ctx.fillStyle = '#4f46e5';
  ctx.beginPath();
  ctx.roundRect(MARGIN, y, CONTENT_W, 112, 18);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'right';
  ctx.font = `bold 32px ${ARABIC_FONT}`;
  ctx.fillText('التقرير المالي والتحليلي الشامل — SuperPOS', PAGE_W - MARGIN - 28, y + 40);

  ctx.fillStyle = '#e0e7ff';
  ctx.font = `bold 20px ${ARABIC_FONT}`;
  ctx.fillText(`الفترة المحددة: ${dateRange}`, PAGE_W - MARGIN - 28, y + 80);

  ctx.textAlign = 'left';
  ctx.font = `16px ${ARABIC_FONT}`;
  ctx.fillText(`تاريخ الإصدار: ${getAlgiersYMD()}`, MARGIN + 28, y + 80);

  y += 138;

  // Summary KPI Cards
  if (data.summary) {
    const kpis = [
      { label: 'إجمالي الإيرادات الصافية', val: formatDZD(data.summary.revenue), color: '#4338ca' },
      {
        label: 'عدد المعاملات المكتملة',
        val: `${num(data.summary.transactions)} عملية`,
        color: '#1d4ed8',
      },
      { label: 'مجمل الربح', val: formatDZD(data.summary.grossProfit ?? 0), color: '#059669' },
      { label: 'المصاريف التشغيلية', val: formatDZD(data.summary.expenses ?? 0), color: '#dc2626' },
      {
        label: 'صافي الربح التشغيلي',
        val: formatDZD(data.summary.netProfit ?? 0),
        color: '#047857',
      },
      {
        label: 'إجمالي المرتجعات',
        val: formatDZD(data.summary.returnsTotal ?? 0),
        color: '#be123c',
      },
    ];

    const cols = 3;
    const gap = 16;
    const cardW = (CONTENT_W - gap * (cols - 1)) / cols;
    const cardH = 92;

    ensureSpace(cardH * 2 + gap + 24);

    kpis.forEach((kpi, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      // RTL order: col 0 on the right
      const cardX = PAGE_W - MARGIN - (col + 1) * cardW - col * gap;
      const cardY = y + row * (cardH + gap);

      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'right';
      ctx.font = `bold 17px ${ARABIC_FONT}`;
      ctx.fillText(kpi.label, cardX + cardW - 18, cardY + 30);

      ctx.fillStyle = kpi.color;
      ctx.font = `bold 24px ${ARABIC_FONT}`;
      ctx.fillText(truncateToFit(ctx, kpi.val, cardW - 36), cardX + cardW - 18, cardY + 64);
    });

    y += cardH * 2 + gap + 32;
  }

  const drawTable = (title: string, columns: PdfTableColumn[], rows: string[][]) => {
    if (rows.length === 0) return;

    const rowH = 44;
    const headerH = 48;
    ensureSpace(headerH + rowH + 60);

    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'right';
    ctx.font = `bold 24px ${ARABIC_FONT}`;
    ctx.fillText(title, PAGE_W - MARGIN, y + 18);
    y += 42;

    const drawHeaderRow = () => {
      ctx.fillStyle = '#4f46e5';
      ctx.fillRect(MARGIN, y, CONTENT_W, headerH);

      ctx.fillStyle = '#ffffff';
      ctx.font = `bold 18px ${ARABIC_FONT}`;
      let xRight = PAGE_W - MARGIN;
      for (const col of columns) {
        const colW = CONTENT_W * col.widthRatio;
        const align = col.align ?? 'right';
        ctx.textAlign = align;
        const tx =
          align === 'center'
            ? xRight - colW / 2
            : align === 'left'
              ? xRight - colW + 14
              : xRight - 14;
        ctx.fillText(truncateToFit(ctx, col.label, colW - 24), tx, y + headerH / 2);
        xRight -= colW;
      }
      y += headerH;
    };

    drawHeaderRow();

    rows.forEach((cells, rowIdx) => {
      if (y + rowH > BOTTOM_LIMIT) {
        newPage();
        drawHeaderRow();
      }

      ctx.fillStyle = rowIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
      ctx.fillRect(MARGIN, y, CONTENT_W, rowH);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.strokeRect(MARGIN, y, CONTENT_W, rowH);

      ctx.fillStyle = '#1e293b';
      ctx.font = `17px ${ARABIC_FONT}`;
      let xRight = PAGE_W - MARGIN;
      columns.forEach((col, colIdx) => {
        const colW = CONTENT_W * col.widthRatio;
        const align = col.align ?? 'right';
        ctx.textAlign = align;
        const tx =
          align === 'center'
            ? xRight - colW / 2
            : align === 'left'
              ? xRight - colW + 14
              : xRight - 14;
        ctx.fillText(truncateToFit(ctx, cells[colIdx] ?? '', colW - 24), tx, y + rowH / 2);
        xRight -= colW;
      });
      y += rowH;
    });

    y += 32;
  };

  if (data.topProducts && data.topProducts.length > 0) {
    drawTable(
      'أفضل المنتجات مبيعاً',
      [
        { label: '#', widthRatio: 0.08, align: 'center' },
        { label: 'اسم المنتج', widthRatio: 0.44, align: 'right' },
        { label: 'الكمية', widthRatio: 0.14, align: 'center' },
        { label: 'الإيرادات', widthRatio: 0.17, align: 'left' },
        { label: 'الربح', widthRatio: 0.17, align: 'left' },
      ],
      data.topProducts.map((p, i) => [
        String(i + 1),
        p.name,
        num(p.qty),
        formatDZD(p.revenue),
        formatDZD(p.profit),
      ])
    );
  }

  if (data.valuation && data.valuation.byCategory) {
    const entries = Object.entries(data.valuation.byCategory);
    if (entries.length > 0) {
      drawTable(
        `تقييم المخزون الحالي (الإجمالي: ${formatDZD(data.valuation.totalValue)})`,
        [
          { label: 'الفئة', widthRatio: 0.5, align: 'right' },
          { label: 'الكمية المتوفرة', widthRatio: 0.22, align: 'center' },
          { label: 'القيمة المالية', widthRatio: 0.28, align: 'left' },
        ],
        entries.map(([cat, st]) => [cat, num(st.qty), formatDZD(st.value)])
      );
    }
  }

  if (data.movements && data.movements.length > 0) {
    drawTable(
      'حركات المخزون خلال الفترة',
      [
        { label: 'التاريخ', widthRatio: 0.28, align: 'right' },
        { label: 'المنتج', widthRatio: 0.54, align: 'right' },
        { label: 'التغير', widthRatio: 0.18, align: 'center' },
      ],
      data.movements
        .slice(0, 60)
        .map(m => [
          m.posting_date,
          m.productName || 'غير معروف',
          m.qty_change > 0 ? `+${num(m.qty_change)}` : num(m.qty_change),
        ])
    );
  }

  if (data.lowStock && data.lowStock.length > 0) {
    drawTable(
      'تنبيهات نواقص المخزون',
      [
        { label: 'المنتج', widthRatio: 0.36, align: 'right' },
        { label: 'الفئة', widthRatio: 0.2, align: 'right' },
        { label: 'المتجر', widthRatio: 0.11, align: 'center' },
        { label: 'المخزن', widthRatio: 0.11, align: 'center' },
        { label: 'الإجمالي', widthRatio: 0.11, align: 'center' },
        { label: 'العجز', widthRatio: 0.11, align: 'center' },
      ],
      data.lowStock.map(item => {
        const total = item.totalStock ?? item.shopStock + item.warehouseStock;
        const min = item.minStock || 10;
        const deficit = Math.max(0, min - total);
        return [
          item.name,
          item.category || 'عام',
          num(item.shopStock),
          num(item.warehouseStock),
          num(total),
          num(deficit),
        ];
      })
    );
  }

  // Draw page numbers footer
  pages.forEach((pageCanvas, idx) => {
    const pCtx = pageCanvas.getContext('2d');
    if (!pCtx) return;
    pCtx.direction = 'rtl';
    pCtx.fillStyle = '#94a3b8';
    pCtx.font = `15px ${ARABIC_FONT}`;
    pCtx.textAlign = 'center';
    pCtx.fillText(`صفحة ${idx + 1} من ${pages.length} — SuperPOS ERP`, PAGE_W / 2, PAGE_H - 36);
  });

  return pages;
}

export const exportToPDF = async (data: ReportData, dateRange: string) => {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pages = renderArabicReportCanvases(data, dateRange);

  pages.forEach((canvas, idx) => {
    if (idx > 0) {
      doc.addPage();
    }
    const imgData = canvas.toDataURL('image/png');
    doc.addImage(imgData, 'PNG', 0, 0, 210, 297);
  });

  const safeFilename = dateRange.replace(/[/\\?%*:|"<>]/g, '_');
  doc.save(`SuperPOS_Report_${safeFilename}.pdf`);
};
