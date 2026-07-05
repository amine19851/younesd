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
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuestion(e.target.value)}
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
