import { logger } from '../../shared/utils/logger';
import { GeminiProvider } from '../providers/GeminiProvider';

export type Transaction = {
  id: number;
  date: string;
  items: Array<{ name: string; qty: number; price: number }>;
  total: number;
  customerId?: number;
};

export type SalesInsights = {
  topProducts: Array<{ name: string; soldQty: number; revenue: number }>;
  peakHours: string[];
  recommendation: string;
  totalRevenue: number;
  transactionCount: number;
};

export class SalesAgent {
  constructor(private gemini: GeminiProvider) {}

  public async analyzeDaily(transactions: Transaction[]): Promise<SalesInsights> {
    if (!transactions || transactions.length === 0) {
      return {
        topProducts: [],
        peakHours: [],
        recommendation: 'لا توجد مبيعات مسجلة لهذا اليوم.',
        totalRevenue: 0,
        transactionCount: 0,
      };
    }

    const totalRevenue = transactions.reduce((sum, t) => sum + t.total, 0);
    const transactionCount = transactions.length;

    const prompt = `
أنت مستشار مبيعات خبير لتطبيق نقطة بيع جزائري (YounesPOS).
تم تسجيل ${transactionCount} معاملة بيع اليوم بإجمالي إيرادات ${totalRevenue} دج.

بيانات المبيعات:
${JSON.stringify(
  transactions.map(t => ({ date: t.date, items: t.items })),
  null,
  2
)}

يرجى تحليل هذه المبيعات وتقديم مخرجات بصيغة JSON تحتوي حصرياً على:
{
  "topProducts": [{"name": "اسم المنتج", "soldQty": 10, "revenue": 5000}], // أكثر 3 منتجات مبيعاً
  "peakHours": ["10:00", "14:00"], // أوقات الذروة (ساعة الشراء الأكثر نشاطاً)
  "recommendation": "نصيحة عملية واحدة لتحسين المبيعات غداً (بالعربية)",
  "totalRevenue": ${totalRevenue},
  "transactionCount": ${transactionCount}
}
`;

    try {
      const insights = await this.gemini.generateJSON<SalesInsights>(prompt);
      logger.debug('🤖 SalesAgent: تحليل اليوم جاهز');
      return insights;
    } catch (error) {
      logger.warn('🤖 SalesAgent: فشل تحليل الذكاء الاصطناعي، يتم استخدام التحليل المحلي.', error);

      // Fallback: Local Calculation
      const productStats = new Map<string, { soldQty: number; revenue: number }>();

      for (const t of transactions) {
        for (const item of t.items) {
          const current = productStats.get(item.name) || { soldQty: 0, revenue: 0 };
          productStats.set(item.name, {
            soldQty: current.soldQty + item.qty,
            revenue: current.revenue + item.qty * item.price,
          });
        }
      }

      const topProducts = Array.from(productStats.entries())
        .map(([name, stats]) => ({ name, ...stats }))
        .sort((a, b) => b.soldQty - a.soldQty)
        .slice(0, 3);

      logger.debug('🤖 SalesAgent: تحليل اليوم جاهز (محلياً)');
      return {
        topProducts,
        peakHours: [],
        recommendation: 'راجع المبيعات يدوياً',
        totalRevenue,
        transactionCount,
      };
    }
  }

  public async getWeeklySummary(transactions: Transaction[]): Promise<string> {
    if (!transactions || transactions.length === 0) {
      return 'لا توجد بيانات كافية لإصدار تقرير أسبوعي.';
    }

    const totalRevenue = transactions.reduce((sum, t) => sum + t.total, 0);

    const prompt = `
أنت مستشار مبيعات خبير لتطبيق نقطة بيع جزائري (YounesPOS).
تم تسجيل ${transactions.length} معاملة بيع هذا الأسبوع بإجمالي إيرادات ${totalRevenue} دج.

تفاصيل العمليات:
${JSON.stringify(
  transactions.map(t => ({ date: t.date, total: t.total })),
  null,
  2
)}

اكتب تقريراً أسبوعياً مختصراً باللغة العربية (بدون تنسيق معقد) يشمل:
1. تقييم عام لأداء الأسبوع.
2. ملاحظة حول أكثر الأيام نشاطاً.
3. توصية واحدة لزيادة المبيعات في الأسبوع القادم.
`;

    try {
      return await this.gemini.generate(prompt);
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (error) {
      return `ملخص الأسبوع: إجمالي المبيعات ${totalRevenue} دج من ${transactions.length} معاملة. (تعذر توليد التقرير الذكي).`;
    }
  }
}
