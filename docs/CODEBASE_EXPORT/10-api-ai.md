

===== FILE: src/ai/agents/AssistantAgent.ts (43 lines) =====
```typescript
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

```


===== FILE: src/ai/agents/RestockAgent.ts (179 lines) =====
```typescript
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

```


===== FILE: src/ai/agents/SalesAgent.ts (126 lines) =====
```typescript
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

```


===== FILE: src/ai/components/ChatWidget.tsx (115 lines) =====
```typescript
import { logger } from '../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
import { Bot, Send, X, Loader2 } from 'lucide-react';
import { AssistantAgent } from '../agents/AssistantAgent';
import type { StoreContext } from '../agents/AssistantAgent';
import { GeminiProvider } from '../providers/GeminiProvider';

interface ChatWidgetProps {
  context: StoreContext;
}

export function ChatWidget({ context }: ChatWidgetProps) {
  // 🔒 لا نعتمد على مفتاح في العميل؛ التوليد يتم عبر الخادم.
  const [isOpen, setIsOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [agent, setAgent] = useState<AssistantAgent | null>(null);

  useEffect(() => {
    try {
      const gemini = new GeminiProvider();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAgent(new AssistantAgent(gemini));
    } catch (e) {
      logger.error('Failed to initialize Gemini Provider:', e);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || !agent) return;

    setIsLoading(true);
    setAnswer('');

    try {
      const response = await agent.answer(question, context);
      setAnswer(response);
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (error) {
      setAnswer('عذراً، تعذر الاتصال بالمساعد الذكي.');
    } finally {
      setIsLoading(false);
      setQuestion('');
    }
  };

  return (
    <div className="fixed bottom-6 left-6 z-50 font-cairo" dir="rtl">
      {/* Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-14 h-14 bg-indigo-600 hover:bg-indigo-700 text-white rounded-full shadow-2xl flex items-center justify-center transition-transform hover:scale-110 active:scale-95"
      >
        {isOpen ? <X className="w-6 h-6" /> : <Bot className="w-8 h-8" />}
      </button>

      {/* Chat Window */}
      {isOpen && (
        <div className="absolute bottom-16 left-0 w-[300px] h-[400px] bg-white shadow-2xl rounded-2xl border border-slate-100 flex flex-col overflow-hidden animate-in slide-in-from-bottom-5">
          {/* Header */}
          <div className="bg-indigo-600 p-4 text-white flex items-center gap-2 shadow-sm">
            <Bot className="w-5 h-5" />
            <h3 className="font-bold text-sm">المساعد الذكي (YounesPOS)</h3>
          </div>

          {/* Chat Body */}
          <div className="flex-1 p-4 overflow-y-auto bg-slate-50 flex flex-col gap-4">
            {answer ? (
              <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-100 text-sm text-slate-700 leading-relaxed">
                {answer}
              </div>
            ) : (
              <div className="text-center text-slate-400 text-xs mt-10 font-medium">
                مرحباً! أنا المساعد الذكي. <br />
                كيف يمكنني مساعدتك في متجرك اليوم؟
              </div>
            )}

            {isLoading && (
              <div className="flex items-center justify-center gap-2 text-indigo-500 mt-auto">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="text-xs font-bold">جاري التفكير...</span>
              </div>
            )}
          </div>

          {/* Input Area */}
          <form
            onSubmit={handleSubmit}
            className="p-3 bg-white border-t border-slate-100 flex gap-2"
          >
            <input
              type="text"
              value={question}
              onChange={e => setQuestion(e.target.value)}
              placeholder="اسألني أي شيء..."
              className="flex-1 bg-slate-100 border-none rounded-xl px-3 py-2 text-xs font-medium focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
              disabled={isLoading}
            />
            <button
              type="submit"
              disabled={!question.trim() || isLoading}
              className="p-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl disabled:opacity-50 transition-colors flex items-center justify-center"
            >
              <Send className="w-4 h-4 rtl:-scale-x-100" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

```


===== FILE: src/ai/providers/GeminiProvider.ts (88 lines) =====
```typescript
import { AppError, ErrorCode } from '../../core/errors/AppError';
import { getApiBase } from '../../api/client';

interface CacheEntry {
  result: string;
  timestamp: number;
}

/**
 * 🔒 GeminiProvider
 * يمرّ كل التوليد عبر الخادم (الخادم يملك GEMINI_API_KEY في .env).
 * لا يوجد أي مفتاح سري داخل حزمة العميل.
 */
export class GeminiProvider {
  private cache: Map<string, CacheEntry>;
  private readonly CACHE_TTL = 300000; // 5 minutes

  constructor() {
    this.cache = new Map<string, CacheEntry>();
  }

  public async generate(prompt: string): Promise<string> {
    const cacheKey = prompt.substring(0, 100);
    const cached = this.cache.get(cacheKey);

    if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
      return cached.result;
    }

    try {
      const response = await fetch(`${getApiBase()}/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData?.error || `HTTP ${response.status}`);
      }

      const data = await response.json();
      const text: string | undefined = data.text ?? data.answer;

      if (!text) {
        throw new Error('Invalid response format from AI server');
      }

      this.cache.set(cacheKey, { result: text, timestamp: Date.now() });
      return text;
    } catch (error: unknown) {
      throw new AppError(
        ErrorCode.AI_ERROR,
        `فشل في الاتصال بمزود الذكاء الاصطناعي: ${error.message}`
      );
    }
  }

  public async generateJSON<T>(prompt: string): Promise<T> {
    const jsonPrompt = `${prompt}\nأجب بـ JSON فقط بدون أي نص إضافي`;
    const responseText = await this.generate(jsonPrompt);

    try {
      return JSON.parse(responseText) as T;
      // eslint-disable-next-line unused-imports/no-unused-vars
    } catch (firstError) {
      // If parsing fails, try to clean up markdown code blocks
      try {
        let cleanedText = responseText.trim();
        if (cleanedText.startsWith('```json')) {
          cleanedText = cleanedText
            .replace(/^```json/, '')
            .replace(/```$/, '')
            .trim();
        } else if (cleanedText.startsWith('```')) {
          cleanedText = cleanedText.replace(/^```/, '').replace(/```$/, '').trim();
        }
        return JSON.parse(cleanedText) as T;
      } catch (secondError: unknown) {
        throw new AppError(
          ErrorCode.AI_ERROR,
          `فشل في تحليل مخرجات الذكاء الاصطناعي إلى JSON: ${secondError.message}`
        );
      }
    }
  }
}

```


===== FILE: src/api/client.ts (231 lines) =====
```typescript
const RAW_BASE = import.meta.env.VITE_API_URL || 'http://127.0.0.1:3000';
export const API_BASE = RAW_BASE.replace(/\/+$/, '');
export function getApiBase(): string {
  return API_BASE;
}

export class AppError extends Error {
  status: number;
  payload: unknown;
  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.payload = payload;
  }
}

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('younes_api_token');
  return token ? { Authorization: `Bearer ${token.replace(/^"|"$/g, '').trim()}` } : {};
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { timeoutMs?: number; retries?: number } = {}
): Promise<T> {
  const { timeoutMs = 15000, retries = 1, headers, ...rest } = options;
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...rest,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
          ...(headers as Record<string, string> | undefined),
        },
      });
      const contentType = res.headers.get('content-type') ?? '';
      const isJson = contentType.includes('application/json');
      const text = await res.text();
      // Only parse JSON when the server actually returns JSON — prevents "Unexpected token '<'" on HTML error pages
      const data =
        isJson && text
          ? (() => {
              try {
                return JSON.parse(text);
              } catch {
                return null;
              }
            })()
          : null;
      if (!res.ok)
        throw new AppError(data?.error || `HTTP ${res.status}`, res.status, data ?? text);
      return (isJson ? data : text) as T;
    } catch (err) {
      const isAbort = (err as Error).name === 'AbortError';
      const isNetwork = !(err instanceof AppError);
      if ((isAbort || isNetwork) && attempt < retries) {
        attempt++;
        continue;
      }
      if (err instanceof AppError) throw err;
      if (isAbort) throw new AppError('Request timed out', 0);
      throw new AppError((err as Error).message || 'Network error', 0);
    } finally {
      clearTimeout(timer);
    }
  }
}

// ─── الدوال القديمة للتوافقية (Wrappers) ─────────────────────

export const ProductsAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getAll: (options?: RequestInit) => apiFetch<unknown[]>('/api/products', options),

  create: (p: unknown) =>
    apiFetch<{ success: boolean; product: unknown }>('/api/products', {
      method: 'POST',
      body: JSON.stringify(p),
    }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update: (id: string | number, p: unknown) =>
    apiFetch<{ success: boolean; product: unknown }>(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(p),
    }),
  remove: (id: string | number) =>
    apiFetch<{ success: boolean }>(`/api/products/${id}`, { method: 'DELETE' }),
  fetchTempImage: (query: string) =>
    apiFetch<{ url: string }>(`/api/fetch-temp-image?q=${encodeURIComponent(query)}`),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bulkAutoCategorize: () => apiFetch<any>('/api/products/bulk-auto-categorize', { method: 'POST' }),
  getImage: (id: string | number) =>
    apiFetch<{ success: boolean; imageUrl: string }>(`/api/products/${id}/image`),
};

export const InventoryAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adjust: (body: any) =>
    apiFetch<unknown>('/api/inventory/adjust', { method: 'POST', body: JSON.stringify(body) }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  packUnpack: (body: any) =>
    apiFetch<unknown>('/api/inventory/pack-unpack', { method: 'POST', body: JSON.stringify(body) }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  diagnose: () => apiFetch<unknown>('/api/system/doctor/diagnose'),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fix: (body: any) =>
    apiFetch<unknown>('/api/system/doctor/fix', { method: 'POST', body: JSON.stringify(body) }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  merge: (body: any) =>
    apiFetch<unknown>('/api/system/doctor/merge', { method: 'POST', body: JSON.stringify(body) }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  purchase: (body: any) =>
    apiFetch<unknown>('/api/purchase', { method: 'POST', body: JSON.stringify(body) }),
};

export const CustomersAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getAll: (options?: RequestInit) => apiFetch<unknown[]>('/api/customers', options),

  create: (c: unknown) =>
    apiFetch<{ success: boolean; customer: unknown }>('/api/customers', {
      method: 'POST',
      body: JSON.stringify(c),
    }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update: (id: string | number, c: unknown) =>
    apiFetch<{ success: boolean; customer: unknown }>(`/api/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(c),
    }),
  remove: (id: string | number) =>
    apiFetch<{ success: boolean }>(`/api/customers/${id}`, { method: 'DELETE' }),
  getLedger: (id: string | number) => apiFetch<unknown[]>(`/api/customers/${id}/ledger`),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pay: (id: string | number, body: any) =>
    apiFetch<{ success: boolean }>(`/api/customers/${id}/payment`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const PosAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  checkout: (body: any) =>
    apiFetch<unknown>('/api/checkout', { method: 'POST', body: JSON.stringify(body) }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  heartbeat: () => apiFetch<unknown>('/api/heartbeat'),
  getIp: () => apiFetch<{ ip: string }>('/api/ip'),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scanBarcode: (barcode: string) =>
    apiFetch<unknown>('/api/phone/barcode', { method: 'POST', body: JSON.stringify({ barcode }) }),
};

export const ReturnsAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  submitReturn: (payload: any) =>
    apiFetch<unknown>('/api/returns', { method: 'POST', body: JSON.stringify(payload) }),
};

export const DocumentsAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getAll: () => apiFetch<unknown[]>('/api/documents'),
  getById: async (id: string) => {
    const docs = await DocumentsAPI.getAll();
    const doc = docs.find(d => d.id === id);
    if (!doc) throw new Error('Original sale document not found or invalid');
    return doc;
  },
};

export const AiAPI = {
  scanInvoice: (image: string, mimeType: string) =>
    apiFetch<unknown>('/api/ocr/scan-invoice', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
    }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  extractDate: (image: string, mimeType: string) =>
    apiFetch<unknown>('/api/ocr/extract-date', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
    }),
  voiceCommand: (text: string) =>
    apiFetch<unknown>('/api/voice-command', { method: 'POST', body: JSON.stringify({ text }) }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  restockAdvice: () => apiFetch<unknown>('/api/predictive-restock'),

  analytics: (query: string, stats?: unknown) =>
    apiFetch<unknown>('/api/phone/analytics', {
      method: 'POST',
      body: JSON.stringify({ query, stats }),
    }),
};

export const ImagesAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  search: (q: string) => apiFetch<unknown>(`/api/search-image?q=${encodeURIComponent(q)}`),
};

export function getApiToken(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('younes_api_token');
  return raw ? raw.replace(/^"|"$/g, '').trim() : null;
}

export function setApiToken(token: string): void {
  if (typeof window !== 'undefined') localStorage.setItem('younes_api_token', token);
}

export function clearApiToken(): void {
  if (typeof window !== 'undefined') localStorage.removeItem('younes_api_token');
}

export function getAssetUrl(p?: string | null): string {
  if (!p) return '';
  return `${API_BASE}${p.startsWith('/') ? p : '/' + p}`;
}

```


===== FILE: src/api/reports.ts (30 lines) =====
```typescript
import { apiFetch } from './client';
import {
  ReportSummarySchema,
  ValuationSchema,
  MovementsSchema,
  TopProductsSchema,
} from '../schemas/reports';

export type ReportFilters = { from: string; to: string };

const qs = (f: ReportFilters) => {
  const p = new URLSearchParams();
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const fetchSummary = async (f: ReportFilters) =>
  ReportSummarySchema.parse(await apiFetch(`/api/reports/summary${qs(f)}`));

export const fetchValuation = async (f: ReportFilters) =>
  ValuationSchema.parse(await apiFetch(`/api/reports/valuation${qs(f)}`));

export const fetchMovements = async (f: ReportFilters) =>
  MovementsSchema.parse(await apiFetch(`/api/reports/movements${qs(f)}`));

export const fetchTopProducts = async (f: ReportFilters) =>
  TopProductsSchema.parse(await apiFetch(`/api/reports/top-products${qs(f)}`));

```
