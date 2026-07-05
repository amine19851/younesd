import { logger } from '../../shared/utils/logger';
import { GeminiProvider } from '../providers/GeminiProvider';
import { formatDZD } from '../../shared/utils/format';

export type Product = {
  id: string | number;
  name: string;
  category: string;
  shopStock: number;
  warehouseStock: number;
  minStock: number;
  buyPrice: number;
  salesHistory?: Array<{ date: string; qty: number }>;
};

export type RestockPlan = {
  productId: string | number;
  productName: string;
  category: string;
  currentStock: number;
  minStock: number;
  recommendedQty: number;
  estimatedDaysLeft: number;
  urgency: 'critical' | 'high' | 'medium';
  estimatedCost: number;
  suggestedSupplier: string;
};

export class RestockAgent {
  constructor(private gemini: GeminiProvider) {}

  private calculateLocally(products: Product[]): RestockPlan[] {
    const plans: RestockPlan[] = [];

    for (const p of products) {
      const currentStock = p.shopStock + p.warehouseStock;

      let avgDaily = 1;
      if (p.salesHistory && p.salesHistory.length > 0) {
        const totalQty = p.salesHistory.reduce((sum, h) => sum + h.qty, 0);
        avgDaily = totalQty / p.salesHistory.length;
      }
      // تجنب القسمة على صفر أو أرقام سالبة
      avgDaily = Math.max(0.1, avgDaily);

      const estimatedDaysLeft = Math.round(currentStock / avgDaily);

      if (estimatedDaysLeft <= 14) {
        let urgency: 'critical' | 'high' | 'medium' = 'medium';
        if (estimatedDaysLeft <= 3) urgency = 'critical';
        else if (estimatedDaysLeft <= 7) urgency = 'high';

        const recommendedQty = Math.max(10, Math.round(avgDaily * 15 - currentStock + p.minStock));
        const estimatedCost = recommendedQty * (p.buyPrice || 0);

        plans.push({
          productId: p.id,
          productName: p.name,
          category: p.category,
          currentStock,
          minStock: p.minStock,
          recommendedQty,
          estimatedDaysLeft,
          urgency,
          estimatedCost,
          suggestedSupplier: 'مورد عام', // سيتم تحديثه بواسطة الذكاء الاصطناعي
        });
      }
    }

    return plans.sort((a, b) => a.estimatedDaysLeft - b.estimatedDaysLeft);
  }

  public async predict(products: Product[]): Promise<RestockPlan[]> {
    const localPlans = this.calculateLocally(products);

    if (localPlans.length === 0) {
      return [];
    }

    // إرسال المنتجات الحرجة وعالية الأهمية فقط للذكاء الاصطناعي لتقليل استهلاك الـ Token
    const criticalPlans = localPlans.filter(p => p.urgency === 'critical' || p.urgency === 'high');

    if (criticalPlans.length === 0) {
      return localPlans; // لا حاجة للذكاء الاصطناعي إذا كانت كلها Medium
    }

    const prompt = `
أنت خبير إمداد وتموين لتطبيق نقطة بيع جزائري (YounesPOS).
تم حساب هذه النواقص آلياً بناءً على متوسط البيع.
يرجى مراجعة الكميات المقترحة وتحديد المورد المحلي الجزائري الأمثل لكل منتج بناءً على فئته.

البيانات:
${JSON.stringify(
  criticalPlans.map(p => ({
    productId: p.productId,
    productName: p.productName,
    category: p.category,
    recommendedQty: p.recommendedQty,
  })),
  null,
  2
)}

أعد JSON يحتوي مصفوفة (Array) بنفس المنتجات مع تحديث حقل suggestedSupplier ليكون اسماً حقيقياً لمورد جزائري معروف لتلك الفئة (مثال: صومام، سيفيتال، حمود بوعلام، أو 'مورد جملة محلي')، ويمكنك تعديل recommendedQty إذا رأيت أن الرقم يحتاج تقريباً.
يجب أن يكون الـ JSON مطابقاً لهذا التنسيق:
[
  { "productId": 1, "recommendedQty": 50, "suggestedSupplier": "سيفيتال" }
]
`;

    try {
      type AIResponse = { productId: number; recommendedQty: number; suggestedSupplier: string }[];
      const aiUpdates = await this.gemini.generateJSON<AIResponse>(prompt);

      logger.debug('🤖 RestockAgent: تم تحديث الخطة بواسطة الذكاء الاصطناعي');

      // دمج التحديثات
      return localPlans.map(local => {
        const update = aiUpdates.find(u => u.productId === local.productId);
        if (update) {
          return {
            ...local,
            recommendedQty: update.recommendedQty,
            estimatedCost:
              update.recommendedQty * (products.find(p => p.id === local.productId)?.buyPrice || 0),
            suggestedSupplier: update.suggestedSupplier,
          };
        }
        return local;
      });
    } catch (error) {
      logger.warn(
        '🤖 RestockAgent: فشل الذكاء الاصطناعي، يتم الاعتماد على الحساب المحلي فقط.',
        error
      );
      return localPlans;
    }
  }

  public generatePurchaseOrder(plans: RestockPlan[]): string {
    if (!plans || plans.length === 0) {
      return 'لا توجد طلبات شراء مقترحة.';
    }

    const today = new Intl.DateTimeFormat('ar-DZ', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date());

    const totalOrderCost = plans.reduce((sum, p) => sum + p.estimatedCost, 0);

    let poText = `=== أمر شراء مقترح (YounesPOS) ===\n`;
    poText += `التاريخ: ${today}\n`;
    poText += `إجمالي التكلفة المتوقعة: ${formatDZD(totalOrderCost)}\n`;
    poText += `-----------------------------------\n\n`;

    // تجميع حسب المورد
    const bySupplier = new Map<string, RestockPlan[]>();
    for (const p of plans) {
      const list = bySupplier.get(p.suggestedSupplier) || [];
      list.push(p);
      bySupplier.set(p.suggestedSupplier, list);
    }

    bySupplier.forEach((items, supplier) => {
      poText += `[المورد المقترح: ${supplier}]\n`;
      items.forEach(item => {
        poText += `- ${item.productName} | الكمية المطلوبة: ${item.recommendedQty} | التكلفة التقديرية: ${formatDZD(item.estimatedCost)}\n`;
      });
      poText += `\n`;
    });

    poText += `===================================`;
    return poText;
  }
}
