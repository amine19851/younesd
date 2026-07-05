import type { LedgerEntry, ErpDocument } from '../shared/types';

export function getInitialLedgerAndDocs(): {
  initialLedger: LedgerEntry[];
  initialDocuments: ErpDocument[];
} {
  const formatDate = (date: Date) => {
    return date.toISOString().replace('T', ' ').substring(0, 16);
  };

  const now = new Date();
  const dToday = formatDate(now);
  const dYesterday = formatDate(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const d3DaysAgo = formatDate(new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000));
  const d4DaysAgo = formatDate(new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000));
  const d5DaysAgo = formatDate(new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000));
  const d10DaysAgo = formatDate(new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000));
  const d15DaysAgo = formatDate(new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000));
  const d25DaysAgo = formatDate(new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000));
  const d45DaysAgo = formatDate(new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000));
  const d50DaysAgo = formatDate(new Date(now.getTime() - 50 * 24 * 60 * 60 * 1000));
  const d55DaysAgo = formatDate(new Date(now.getTime() - 55 * 24 * 60 * 60 * 1000));

  const initialDocuments: ErpDocument[] = [
    {
      id: 'DOC-OPEN-001',
      type: 'opening',
      date: d55DaysAgo,
      amount: 9000000,
      status: 'posted',
      details: 'الرصيد الافتتاحي لمخزون أول المدة',
    },
    {
      id: 'DOC-SALE-001',
      type: 'sale',
      date: dToday,
      amount: 145600,
      status: 'posted',
      details: 'حليب لوموند ×320، سكر سيفيتال ×280',
    },
    {
      id: 'DOC-SALE-002',
      type: 'sale',
      date: dToday,
      amount: 100000,
      status: 'posted',
      details: 'قهوة فاكتو ×94، مشروب حمود بوعلام ×112',
    },
    {
      id: 'DOC-SCRAP-001',
      type: 'scrap',
      date: dToday,
      amount: 4500,
      status: 'posted',
      details: 'حليب لوموند 1 لتر - الكمية: 50 (تالف انتهاء الصلاحية)',
    },
    {
      id: 'DOC-PURCHASE-001',
      type: 'purchase',
      date: dToday,
      amount: 150000,
      status: 'posted',
      details: 'سكر سيفيتال ×1000',
    },
    {
      id: 'DOC-SALE-003',
      type: 'sale',
      date: dYesterday,
      amount: 320000,
      status: 'posted',
      details: 'شحنة مبيعات التجزئة الصباحية والمسائية',
    },
    {
      id: 'DOC-PURCHASE-002',
      type: 'purchase',
      date: dYesterday,
      amount: 500000,
      status: 'posted',
      details: 'قهوة فاكتو ×2000',
    },
    {
      id: 'DOC-SALE-004',
      type: 'sale',
      date: d3DaysAgo,
      amount: 450000,
      status: 'posted',
      details: 'مبيعات يومية - عطلة نهاية الأسبوع',
    },
    {
      id: 'DOC-SCRAP-002',
      type: 'scrap',
      date: d4DaysAgo,
      amount: 12000,
      status: 'posted',
      details: 'عصير رامي برتقال - الكمية: 100 (كسر شحنة التفريغ)',
    },
    {
      id: 'DOC-PURCHASE-003',
      type: 'purchase',
      date: d5DaysAgo,
      amount: 800000,
      status: 'posted',
      details: 'عصير رامي برتقال ×5000، مشروبات حمود ×2000',
    },
    {
      id: 'DOC-SALE-005',
      type: 'sale',
      date: d10DaysAgo,
      amount: 1200000,
      status: 'posted',
      details: 'مبيعات الأسبوع الثاني من الشهر الجاري',
    },
    {
      id: 'DOC-PAY-001',
      type: 'payment',
      date: d15DaysAgo,
      amount: 1500000,
      status: 'posted',
      details: 'تسديد دفعات جزئية لحساب الموردين',
    },
    {
      id: 'DOC-SALE-006',
      type: 'sale',
      date: d25DaysAgo,
      amount: 2800000,
      status: 'posted',
      details: 'مبيعات مجمعة - منتصف الشهر',
    },
    {
      id: 'DOC-SCRAP-003',
      type: 'scrap',
      date: d25DaysAgo,
      amount: 30000,
      status: 'posted',
      details: 'مواد تنظيف مختلفة - تلف عجز الجرد الربعي',
    },
    {
      id: 'DOC-SALE-007',
      type: 'sale',
      date: d45DaysAgo,
      amount: 5000000,
      status: 'posted',
      details: 'إجمالي مبيعات الشهر المنصرم',
    },
    {
      id: 'DOC-PAY-002',
      type: 'payment',
      date: dToday,
      amount: 1500000,
      status: 'posted',
      details: 'تسديد دفعة نقدية ثانية للمورد ياسين صيد',
    },
    {
      id: 'DOC-PURCHASE-004',
      type: 'purchase',
      date: d50DaysAgo,
      amount: 2000000,
      status: 'posted',
      details: 'فاتورة توريد رئيسية - شركة سيفيتال',
    },
  ];

  const initialLedger: LedgerEntry[] = [];

  // Helper to push double entries
  const addEntry = (
    date: string,
    account: LedgerEntry['account'],
    debit: number,
    credit: number,
    desc: string,
    docRef: string,
    step: number
  ) => {
    initialLedger.push({
      id: `TX-${docRef}-${step}`,
      date,
      account,
      debit,
      credit,
      description: desc,
      documentRef: docRef,
    });
  };

  initialDocuments.forEach(doc => {
    if (doc.type === 'opening') {
      // Inventory debit, equity credit
      addEntry(
        doc.date,
        'inventory',
        doc.amount,
        0,
        'إثبات قيمة مخزون أول المدة - الرصيد الافتتاحي',
        doc.id,
        1
      );
      addEntry(doc.date, 'equity', 0, doc.amount, 'رأس المال / حقوق الملكية الافتتاحية', doc.id, 2);
    } else if (doc.type === 'sale') {
      const cogsAmount = Math.round(doc.amount * 0.8);
      // Sale cash debit, revenue credit
      addEntry(doc.date, 'cash', doc.amount, 0, `مبيعات نقدية - فاتورة ${doc.id}`, doc.id, 1);
      addEntry(doc.date, 'revenue', 0, doc.amount, `إيرادات مبيعات - فاتورة ${doc.id}`, doc.id, 2);
      // COGS debit, inventory credit
      addEntry(
        doc.date,
        'cogs',
        cogsAmount,
        0,
        `تكلفة البضاعة المباعة - فاتورة ${doc.id}`,
        doc.id,
        3
      );
      addEntry(
        doc.date,
        'inventory',
        0,
        cogsAmount,
        `تفريغ مخزون مبيعات - فاتورة ${doc.id}`,
        doc.id,
        4
      );
    } else if (doc.type === 'purchase') {
      // Inventory debit, payables credit
      addEntry(
        doc.date,
        'inventory',
        doc.amount,
        0,
        `زيادة مخزون مشتريات - فاتورة ${doc.id}`,
        doc.id,
        1
      );
      addEntry(
        doc.date,
        'payables',
        0,
        doc.amount,
        `مستحقات ذمم الموردين - فاتورة ${doc.id}`,
        doc.id,
        2
      );
    } else if (doc.type === 'scrap') {
      // Scrap expense debit, inventory credit
      addEntry(
        doc.date,
        'scrap_expense',
        doc.amount,
        0,
        `خسائر توالف/عجز مخزني - مستند ${doc.id}`,
        doc.id,
        1
      );
      addEntry(
        doc.date,
        'inventory',
        0,
        doc.amount,
        `تسوية خفض المخزن السلعي - مستند ${doc.id}`,
        doc.id,
        2
      );
    } else if (doc.type === 'payment') {
      // Payables debit, cash credit
      addEntry(
        doc.date,
        'payables',
        doc.amount,
        0,
        `تسديد حساب موردين - مستند ${doc.id}`,
        doc.id,
        1
      );
      addEntry(
        doc.date,
        'cash',
        0,
        doc.amount,
        `صرف نقدي لتسوية ديون الموردين - مستند ${doc.id}`,
        doc.id,
        2
      );
    }
  });

  return { initialLedger, initialDocuments };
}
