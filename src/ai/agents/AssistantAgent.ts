import { logger } from '../../shared/utils/logger';
import { GeminiProvider } from '../providers/GeminiProvider';
import { formatDZD } from '../../shared/utils/format';

export type StoreContext = {
  todaySales: number;
  todayTransactions: number;
  lowStockCount: number;
  totalDebt: number;
  topProduct?: string;
};

export class AssistantAgent {
  constructor(private gemini: GeminiProvider) {}

  public async answer(question: string, context: StoreContext): Promise<string> {
    const prompt = `
أنت المساعد الذكي لنظام (YounesPOS)، تطبيق إدارة نقاط البيع في الجزائر.
مهمتك هي الإجابة على استفسارات المستخدم (صاحب المتجر) بدقة، بناءً على حالة المتجر الحالية.
أجب باللغة العربية، بأسلوب مهني وموجز (أقل من 3 جمل).

السياق الحالي للمتجر:
- مبيعات اليوم: ${formatDZD(context.todaySales)}
- عدد الحركات اليوم: ${context.todayTransactions}
- عدد المنتجات التي أوشكت على النفاد: ${context.lowStockCount}
- إجمالي ديون الزبائن: ${formatDZD(context.totalDebt)}
- أكثر منتج مبيعاً: ${context.topProduct || 'غير متوفر'}

سؤال المستخدم:
"${question}"
`;

    try {
      // نستخدم التوليد النصي العادي هنا وليس JSON
      const response = await this.gemini.generate(prompt);
      return response.trim();
    } catch (error) {
      logger.error('🤖 AssistantAgent Error:', error);
      return 'عذراً، تعذر الاتصال بالمساعد الذكي.';
    }
  }
}
