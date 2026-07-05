import { AppError, ErrorCode } from '../../core/errors/AppError';
import { getApiBase } from '../../api/client';

type AiGenerateResponse = {
  text?: string;
  answer?: string;
  error?: string;
};

const getErrorMessage = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error);
};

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
        const errorData = (await response.json().catch(() => ({}))) as AiGenerateResponse;
        throw new Error(errorData?.error || `HTTP ${response.status}`);
      }

      const data = (await response.json()) as AiGenerateResponse;
      const text: string | undefined = data.text ?? data.answer;

      if (!text) {
        throw new Error('Invalid response format from AI server');
      }

      this.cache.set(cacheKey, { result: text, timestamp: Date.now() });
      return text;
    } catch (error: unknown) {
      throw new AppError(
        ErrorCode.AI_ERROR,
        `فشل في الاتصال بمزود الذكاء الاصطناعي: ${getErrorMessage(error)}`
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
          `فشل في تحليل مخرجات الذكاء الاصطناعي إلى JSON: ${getErrorMessage(secondError)}`
        );
      }
    }
  }
}
