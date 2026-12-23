import React from 'react';
import {
  Monitor,
  Maximize2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  LayoutGrid,
  Image as ImageIcon,
  CheckCircle2,
  Keyboard,
  Minimize,
  AppWindow,
  Sliders,
} from 'lucide-react';
import {
  useDisplaySettings,
  ZOOM_PRESETS,
  MIN_ZOOM,
  MAX_ZOOM,
  ZOOM_STEP,
  type GridDensity,
  type GridColumnsOption,
} from '../../../shared/utils/displaySettings';
import { useStore } from '../../../store/useStore';
import { notify } from '../../../shared/notify';
import type { PosEnterCheckoutMode } from '../parseSettings';

export default function DisplaySettings() {
  const { config, updateConfig, resetDefaults, zoomIn, zoomOut } = useDisplaySettings();
  const posEnterCheckoutMode = useStore(
    state =>
      (state.settings?.posEnterCheckoutMode as PosEnterCheckoutMode | undefined) ?? 'two_step'
  );
  const currentUserRole = useStore(state => state.currentUser?.role?.name);
  const canEditStorePolicy = !currentUserRole || currentUserRole === 'admin';

  const handleSelectEnterMode = async (nextMode: PosEnterCheckoutMode) => {
    if (!canEditStorePolicy || nextMode === posEnterCheckoutMode) return;
    try {
      const saveSettings = useStore.getState().saveSettings;
      if (typeof saveSettings === 'function') {
        await saveSettings({ posEnterCheckoutMode: nextMode });
        notify.success(
          nextMode === 'two_step'
            ? 'تم تفعيل وضع التأكيد المزدوج الآمن بمفتاح Enter'
            : 'تم تفعيل وضع البيع النقدي الفوري بضغطة Enter واحدة'
        );
      } else {
        useStore.setState(prev => ({
          settings: { ...prev.settings, posEnterCheckoutMode: nextMode },
        }));
      }
    } catch {
      notify.error('تعذر حفظ إعداد سلوك مفتاح Enter');
    }
  };

  const zoomPercent = Math.round(config.zoomFactor * 100);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    updateConfig({ zoomFactor: val });
  };

  return (
    <div className="space-y-6 max-w-4xl" dir="rtl">
      {/* Top Header */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-start gap-4">
        <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
          <Monitor className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">
            إعدادات الشاشة ومقاسات العرض
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            التحكم في نسبة تكبير الواجهة، مقاسات النوافذ، وكثافة الأزرار لتتناسب تماماً مع شاشتك
            (شاشات اللمس، الحواسيب المحمولة، والشاشات الكبيرة).
          </p>
        </div>
      </div>

      {/* 1. UI Zoom Factor Section */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                نسبة تحجيم الواجهة (UI Zoom)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                تكبير أو تصغير عناصر التطبيق والنصوص والنوافذ بنقرة زر واحدة
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span
              data-testid="zoom-display-value"
              className="text-xl font-black px-4 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
            >
              {zoomPercent}%
            </span>
          </div>
        </div>

        {/* Range Slider and Step Buttons */}
        <div className="space-y-4 pt-2">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={zoomOut}
              disabled={config.zoomFactor <= MIN_ZOOM}
              aria-label="تصغير الواجهة"
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 transition-all disabled:opacity-40"
              title="تصغير (Ctrl + Minus)"
            >
              <ZoomOut className="w-5 h-5" />
            </button>

            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={ZOOM_STEP}
              value={config.zoomFactor}
              onChange={handleSliderChange}
              data-testid="zoom-slider"
              aria-label="مقياس نسبة التكبير"
              className="w-full h-2.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-600"
            />

            <button
              type="button"
              onClick={zoomIn}
              disabled={config.zoomFactor >= MAX_ZOOM}
              aria-label="تكبير الواجهة"
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 transition-all disabled:opacity-40"
              title="تكبير (Ctrl + Plus)"
            >
              <ZoomIn className="w-5 h-5" />
            </button>
          </div>

          {/* Preset Buttons */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
            {ZOOM_PRESETS.map(preset => {
              const isSelected = Math.abs(config.zoomFactor - preset.value) < 0.02;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => updateConfig({ zoomFactor: preset.value })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all text-center flex items-center justify-center gap-1.5 ${
                    isSelected
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 hover:border-slate-300'
                  }`}
                >
                  {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          {/* Reset Button and Shortcuts hint */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                اختصارات سريعة: <strong>Ctrl + +</strong> للتكبير | <strong>Ctrl + -</strong>{' '}
                للتصغير | <strong>Ctrl + 0</strong> لإعادة الضبط | <strong>Ctrl + F11</strong> لملء
                الشاشة (<strong>F11</strong> داخل البيع لفتح الدرج)
              </span>
            </div>
            <button
              type="button"
              onClick={resetDefaults}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline transition-colors shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة القياس الافتراضي (100%)</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Window Display Mode */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <AppWindow className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              نمط نافذة البرنامج (Window Mode)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              تحديد كيفية ظهور نافذة التطبيق على شاشة سطح المكتب
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          {/* Kiosk Fullscreen */}
          <div
            onClick={() => updateConfig({ windowMode: 'fullscreen' })}
            className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between ${
              config.windowMode === 'fullscreen'
                ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="w-8 h-8 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center">
                <Maximize2 className="w-4 h-4" />
              </div>
              {config.windowMode === 'fullscreen' && (
                <CheckCircle2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              )}
            </div>
            <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm mb-1">
              ملء الشاشة الكامل (Kiosk POS)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              تغطية الشاشة بالكامل بدون أشرطة ويندوز لتخصيص الحاسوب للبيع السريع ومنع تشتيت الكاشير.
            </p>
          </div>

          {/* Maximized */}
          <div
            onClick={() => updateConfig({ windowMode: 'maximized' })}
            className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between ${
              config.windowMode === 'maximized'
                ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <Monitor className="w-4 h-4" />
              </div>
              {config.windowMode === 'maximized' && (
                <CheckCircle2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              )}
            </div>
            <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm mb-1">
              نافذة مكبرة (الافتراضي)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              شاشة كاملة مريحة مع الإبقاء على شريط ويندوز العلوي لسهولة تصغير أو إغلاق التطبيق.
            </p>
          </div>

          {/* Windowed */}
          <div
            onClick={() => updateConfig({ windowMode: 'windowed' })}
            className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between ${
              config.windowMode === 'windowed'
                ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                <Minimize className="w-4 h-4" />
              </div>
              {config.windowMode === 'windowed' && (
                <CheckCircle2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              )}
            </div>
            <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm mb-1">
              نافذة عادية (Windowed)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              نافذة حرة وقابلة للتصغير والتحريك للعمل بجانب برامج أخرى (Excel / المتصفح) في مكاتب
              الإدارة.
            </p>
          </div>
        </div>
      </div>

      {/* 3. POS Grid Density & Visual Optimization */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
            <LayoutGrid className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              كثافة شبكة الأصناف (POS Grid Density)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              تحديد طريقة توزيع وحجم أزرار السلع في شاشة نقطة البيع
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            {
              id: 'auto' as GridDensity,
              title: 'تلقائي (Auto Responsive)',
              desc: 'يتكيف عدد الأعمدة تلقائياً حسب دقة الشاشة المتصلة',
            },
            {
              id: 'compact' as GridDensity,
              title: 'شبكة مكثفة (Compact)',
              desc: 'عرض أكبر عدد من السلع (5-6 أعمدة) مناسب للسوبرماركت والكتالوجات الكبيرة',
            },
            {
              id: 'comfortable' as GridDensity,
              title: 'شبكة مريحة (Touch POS)',
              desc: 'أزرار كبيرة وواضحة مناسبة لشاشات اللمس والمقاهي والمطاعم',
            },
          ].map(opt => {
            const isSelected = config.gridDensity === opt.id;
            return (
              <div
                key={opt.id}
                onClick={() => updateConfig({ gridDensity: opt.id })}
                className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                  isSelected
                    ? 'border-purple-600 bg-purple-50/40 dark:bg-purple-950/40 shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                    {opt.title}
                  </h4>
                  {isSelected && (
                    <CheckCircle2 className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {opt.desc}
                </p>
              </div>
            );
          })}
        </div>

        {/* Space Savers & Layout Toggles */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <div>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 block">
                عدد أعمدة شبكة المنتجات في نقطة البيع
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                الافتراضي التلقائي يعرض 3 أعمدة على الشاشات العادية وعمودين على الشاشات الضيقة.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'auto' as GridColumnsOption, label: 'تلقائي (3)' },
                  { id: 2 as GridColumnsOption, label: '2 أعمدة' },
                  { id: 3 as GridColumnsOption, label: '3 أعمدة' },
                  { id: 4 as GridColumnsOption, label: '4 أعمدة' },
                ] as const
              ).map(opt => (
                <button
                  key={String(opt.id)}
                  type="button"
                  data-testid={`grid-cols-${String(opt.id)}`}
                  onClick={() => updateConfig({ gridColumns: opt.id })}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                    (config.gridColumns ?? 'auto') === opt.id
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              data-testid="toggle-giant-total-banner"
              checked={config.showGiantTotalBanner !== false}
              onChange={e => updateConfig({ showGiantTotalBanner: e.target.checked })}
              className="mt-0.5 w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <div>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                إظهار شاشة المجموع العملاقة أعلى شبكة المنتجات
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                تعرض المبلغ الإجمالي بخط رقمي بارز (68px) في الجانب الأيسر، وإلغاؤها يعيد سطر
                المجموع المصغّر داخل السلة لتوفير مساحة إضافية للمنتجات.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.showProductImages}
              onChange={e => updateConfig({ showProductImages: e.target.checked })}
              className="mt-0.5 w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <div>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                عرض صور المنتجات في شاشة البيع
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                إلغاء التحديد يحول بطاقات المنتجات إلى عرض نصي فائق السرعة، مما يوفر 40% من المساحة
                الرأسية في الشاشات الصغيرة.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.modalCompact}
              onChange={e => updateConfig({ modalCompact: e.target.checked })}
              className="mt-0.5 w-5 h-5 text-indigo-600 rounded border-slate-300 dark:border-slate-600 focus:ring-indigo-500"
            />
            <div>
              <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                النمط المضغوط للنوافذ المنبثقة (Compact Modals)
              </span>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                يضمن عدم تجاوز النوافذ المنبثقة (مثل الدفع والإضافة) ارتفاع الشاشة، مع تثبيت أزرار
                الحفظ والإلغاء في الأسفل لمنع اختفائها خلف شريط المهام.
              </p>
            </div>
          </label>
        </div>
      </div>

      {/* 3.5 POS Enter Key Checkout Mode */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Keyboard className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              سلوك مفتاح الإدخال (Enter) في شاشة البيع
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              اختر بين التأكيد المزدوج الآمن مع حساب الصرف أو البيع النقدي الفوري بضغطة واحدة
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            data-testid="enter-mode-two-step"
            disabled={!canEditStorePolicy}
            onClick={() => void handleSelectEnterMode('two_step')}
            className={`p-4 rounded-xl border-2 text-right transition-all flex flex-col justify-between disabled:opacity-60 ${
              posEnterCheckoutMode === 'two_step'
                ? 'border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/40 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50'
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                التأكيد المزدوج الآمن (Enter ثم Enter) — موصى به
              </span>
              {posEnterCheckoutMode === 'two_step' && (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              الضغطة الأولى تفتح نافذة الدفع مملوءة بالمبلغ المطابق وجاهزة لكتابة الورقة النقدية
              وحساب الصرف، والضغطة الثانية تؤكد البيع وتطبع الوصل.
            </p>
          </button>

          <button
            type="button"
            data-testid="enter-mode-instant"
            disabled={!canEditStorePolicy}
            onClick={() => void handleSelectEnterMode('instant')}
            className={`p-4 rounded-xl border-2 text-right transition-all flex flex-col justify-between disabled:opacity-60 ${
              posEnterCheckoutMode === 'instant'
                ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 shadow-sm'
                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50'
            }`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                البيع النقدي الفوري بضغطة واحدة (Instant Enter)
              </span>
              {posEnterCheckoutMode === 'instant' && (
                <CheckCircle2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              ضغطة Enter واحدة من السلة تسجل البيع النقدي وتطبع فوراً بدون نافذة، مع بقاء مفتاح F4
              لفتح نافذة الدفع المفصل وحساب الصرف.
            </p>
          </button>
        </div>
      </div>

      {/* 4. Live Interactive Preview */}
      <div className="bg-slate-50 dark:bg-slate-900/60 p-5 rounded-2xl border border-slate-200 dark:border-slate-800">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-2">
          <Monitor className="w-4 h-4 text-indigo-500" />
          معاينة حية لمقاسات الأزرار والخطوط بالنسبة المحددة ({zoomPercent}%)
        </h4>
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-black flex items-center justify-center text-sm">
              عصير
            </div>
            <div>
              <p className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                عصير برتقال طبيعي 1 لتر
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">باركود: 613123456789</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-base font-black text-indigo-600 dark:text-indigo-400">
              180.00 د.ج
            </span>
            <button
              type="button"
              className="px-4 py-2 bg-indigo-600 text-white font-bold rounded-xl text-xs hover:bg-indigo-700 transition-colors shadow-sm"
            >
              إضافة للسلة
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
