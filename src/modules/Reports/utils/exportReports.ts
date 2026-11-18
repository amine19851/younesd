import type * as XLSXType from '@e965/xlsx';
import { formatDZD } from '../../../shared/utils/format';
import type { TopProducts, Valuation, Movements, LowStockItem } from '../../../schemas/reports';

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

export const exportToExcel = async (data: ReportData, dateRange: string) => {
  const XLSX = await import('@e965/xlsx');
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };

  const applySheetCols = (ws: XLSXType.WorkSheet, widths: number[]) => {
    ws['!cols'] = widths.map(wch => ({ wch }));
  };

  const summaryData = [
    ['تقرير المبيعات والنشاط التحليلي', `الفترة المحددة: ${dateRange}`],
    [],
    ['إجمالي الإيرادات (Revenue)', data.summary ? formatDZD(data.summary.revenue) : '0'],
    ['عدد المعاملات (Transactions)', data.summary ? data.summary.transactions : '0'],
    [
      'مجمل الربح (Gross Profit)',
      data.summary && data.summary.grossProfit != null ? formatDZD(data.summary.grossProfit) : '0',
    ],
    [
      'المصاريف التشغيلية (Expenses)',
      data.summary && data.summary.expenses != null ? formatDZD(data.summary.expenses) : '0',
    ],
    [
      'صافي الربح بعد المصاريف (Net Profit)',
      data.summary && data.summary.netProfit != null ? formatDZD(data.summary.netProfit) : '0',
    ],
    [
      'إجمالي المرتجعات (Returns)',
      data.summary && data.summary.returnsTotal != null
        ? formatDZD(data.summary.returnsTotal)
        : '0',
    ],
    [],
    ['المنتجات الأكثر مبيعا'],
    ['الترتيب', 'المنتج', 'الكمية المباعة', 'الإيرادات', 'الربح'],
  ];

  if (data.topProducts) {
    data.topProducts.forEach((p, i) => {
      summaryData.push([
        (i + 1).toString(),
        p.name,
        p.qty.toString(),
        p.revenue.toString(),
        p.profit.toString(),
      ]);
    });
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
  applySheetCols(wsSummary, [34, 30, 16, 18, 18]);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'ملخص المبيعات');

  if (data.movements && data.movements.length > 0) {
    const movementsData = [['حركة المخزون'], ['التاريخ', 'المنتج', 'التغير']];
    data.movements.forEach(m => {
      movementsData.push([
        m.posting_date,
        m.productName || 'غير معروف',
        m.qty_change > 0 ? `+${m.qty_change}` : m.qty_change.toString(),
      ]);
    });
    const wsMovements = XLSX.utils.aoa_to_sheet(movementsData);
    applySheetCols(wsMovements, [22, 32, 14]);
    XLSX.utils.book_append_sheet(wb, wsMovements, 'حركة المخزون');
  }

  if (data.valuation && data.valuation.byCategory) {
    const valuationData = [
      ['تقييم المخزون'],
      ['إجمالي قيمة المخزون', formatDZD(data.valuation.totalValue)],
      [],
      ['حسب التصنيف'],
      ['التصنيف', 'الكمية', 'القيمة'],
    ];
    Object.entries(data.valuation.byCategory).forEach(([cat, stats]) => {
      valuationData.push([cat, stats.qty.toString(), stats.value.toString()]);
    });
    const wsValuation = XLSX.utils.aoa_to_sheet(valuationData);
    applySheetCols(wsValuation, [28, 16, 20]);
    XLSX.utils.book_append_sheet(wb, wsValuation, 'تقييم المخزون');
  }

  if (data.lowStock && data.lowStock.length > 0) {
    const lowStockData = [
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
        (i + 1).toString(),
        item.name,
        item.barcode || '—',
        item.category || 'عام',
        item.shopStock.toString(),
        item.warehouseStock.toString(),
        total.toString(),
        min.toString(),
        deficit.toString(),
      ]);
    });
    const wsLowStock = XLSX.utils.aoa_to_sheet(lowStockData);
    applySheetCols(wsLowStock, [6, 28, 18, 18, 12, 12, 14, 14, 14]);
    XLSX.utils.book_append_sheet(wb, wsLowStock, 'نواقص المخزون');
  }

  const safeFilename = dateRange.replace(/[/\\?%*:|"<>]/g, '_');
  XLSX.writeFile(wb, `SuperPOS_Report_${safeFilename}.xlsx`);
};

const formatPdfMoney = (amount: number): string =>
  `${formatDZD(amount)
    .replace(/\s*د\.?ج$/u, '')
    .trim()} DZD`;

export const exportToPDF = async (data: ReportData, dateRange: string) => {
  const { default: jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');
  const doc = new jsPDF({ orientation: 'portrait' });

  doc.setFontSize(18);
  doc.text(`SuperPOS Analytical Report`, 14, 20);

  doc.setFontSize(12);
  doc.text(`Date Range: ${dateRange}`, 14, 28);

  let yPos = 38;

  if (data.summary) {
    doc.setFontSize(10);
    doc.text(`Total Revenue: ${formatPdfMoney(data.summary.revenue)}`, 14, yPos);
    yPos += 7;
    doc.text(`Total Transactions: ${data.summary.transactions}`, 14, yPos);
    yPos += 7;
    doc.text(`Gross Profit: ${formatPdfMoney(data.summary.grossProfit ?? 0)}`, 14, yPos);
    yPos += 7;
    doc.text(`Expenses: ${formatPdfMoney(data.summary.expenses ?? 0)}`, 14, yPos);
    yPos += 7;
    doc.text(`Net Profit: ${formatPdfMoney(data.summary.netProfit ?? 0)}`, 14, yPos);
    yPos += 7;
    doc.text(`Returns Total: ${formatPdfMoney(data.summary.returnsTotal ?? 0)}`, 14, yPos);
    yPos += 12;
  }

  if (data.topProducts && data.topProducts.length > 0) {
    doc.setFontSize(12);
    doc.text(`Top Selling Products:`, 14, yPos);
    yPos += 5;

    autoTable(doc, {
      startY: yPos,
      head: [['Product', 'Qty', 'Revenue', 'Profit']],
      body: data.topProducts.map(p => [p.name, p.qty, p.revenue, p.profit]),
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229] },
    });

    const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
    yPos = typeof lastY === 'number' ? lastY + 12 : yPos + 40;
  }

  if (data.valuation && data.valuation.byCategory) {
    if (yPos > 240) {
      doc.addPage();
      yPos = 20;
    }
    doc.setFontSize(12);
    doc.text(`Inventory Valuation: ${formatPdfMoney(data.valuation.totalValue)}`, 14, yPos);
    yPos += 5;

    const catBody = Object.entries(data.valuation.byCategory).map(([cat, stats]) => [
      cat,
      stats.qty,
      stats.value,
    ]);

    autoTable(doc, {
      startY: yPos,
      head: [['Category', 'Qty', 'Value']],
      body: catBody,
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229] },
    });
  }

  const safeFilename = dateRange.replace(/[/\\?%*:|"<>]/g, '_');
  doc.save(`SuperPOS_Report_${safeFilename}.pdf`);
};
