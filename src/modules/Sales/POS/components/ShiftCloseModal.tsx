import React, { useState, useEffect, useMemo } from 'react';
import {
  Calculator,
  Banknote,
  Coins,
  RotateCcw,
  Plus,
  Minus,
  AlertTriangle,
  Check,
} from 'lucide-react';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { normalizeArabicNumerals } from '../../../../shared/utils/normalizeArabic';
import { formatDZDPlain } from '../../../../shared/utils/format';

export const MAX_CLOSING_CASH_DZD = 10_000_000; // 1,000,000,000 cents ceiling
const MAX_DENOM_COUNT = 1_000_000;

export const ALGERIAN_BANKNOTES = [2000, 1000, 500, 200] as const;
export const ALGERIAN_COINS = [100, 50, 20, 10, 5] as const;
const ALGERIAN_DENOMINATIONS = [...ALGERIAN_BANKNOTES, ...ALGERIAN_COINS] as const;

const DENOM_PREF_STORAGE_PREFIX = 'superpos_shift_denom_open_';

type DenomCounts = Record<number, number>;

export interface ShiftCloseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCloseShift: (closingCash: number) => void | Promise<unknown>;
  shiftData: {
    id?: string;
    openedAt: string;
    /** المبلغ الافتتاحي بالسنتيمات (Opening float in cents) */
    openingCash?: number;
    openingCashCents?: number;
    cashier?: string;
    [key: string]: unknown;
  } | null;
  serverError?: string | null;
  initialCash?: number;
  isSubmitting?: boolean;
}

function createEmptyDenomCounts(): DenomCounts {
  const counts: DenomCounts = {};
  for (const denom of ALGERIAN_DENOMINATIONS) {
    counts[denom] = 0;
  }
  return counts;
}

function getDenomPrefKey(shiftData: ShiftCloseModalProps['shiftData']): string {
  const cashier =
    typeof shiftData?.cashier === 'string' && shiftData.cashier.trim()
      ? shiftData.cashier.trim()
      : 'default';
  return `${DENOM_PREF_STORAGE_PREFIX}${cashier}`;
}

function readDenomPreference(prefKey: string): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(prefKey) === 'true';
  } catch {
    return false;
  }
}

function writeDenomPreference(prefKey: string, isOpen: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(prefKey, String(isOpen));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function validateClosingCash(val: number): string | null {
  if (typeof val !== 'number' || Number.isNaN(val) || !Number.isFinite(val)) {
    return 'المبلغ غير صالح';
  }
  if (val < 0) {
    return 'المبلغ لا يمكن أن يكون سالباً';
  }
  if (val > MAX_CLOSING_CASH_DZD) {
    return 'المبلغ يتجاوز الحد الأقصى المسموح به (10,000,000 دج)';
  }
  return null;
}

/**
 * Parses a numeric currency input supporting Eastern/Arabic-Indic numerals and commas.
 * Empty input evaluates to 0 so cashiers can clear fields effortlessly.
 */
function parseCashInput(raw: string): number {
  const normalized = normalizeArabicNumerals(raw).replace(/،/g, '.').replace(/,/g, '.').trim();
  if (normalized === '') return 0;
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
    return Number.NaN;
  }
  return Number(normalized);
}

/**
 * Parses non-negative integer note/coin counts from Latin or Arabic numerals.
 */
function parseCountInput(raw: string): number {
  const normalized = normalizeArabicNumerals(raw).trim();
  if (normalized === '') return 0;
  const digitsOnly = normalized.replace(/[^\d]/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number.parseInt(digitsOnly.slice(0, 9), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, MAX_DENOM_COUNT) : 0;
}

function computeGroupCents(denoms: readonly number[], counts: DenomCounts): number {
  return denoms.reduce((sum, d) => sum + d * 100 * (counts[d] || 0), 0);
}

function computeCounterCents(counts: DenomCounts, looseCoinsDzd: number): number {
  const denomCents = computeGroupCents(ALGERIAN_DENOMINATIONS, counts);
  const safeLoose = Number.isFinite(looseCoinsDzd) && looseCoinsDzd > 0 ? looseCoinsDzd : 0;
  return denomCents + Math.round(safeLoose * 100);
}

interface DenominationCardProps {
  denom: number;
  count: number;
  isCoin?: boolean;
  onChangeCount: (denom: number, count: number) => void;
  onStep: (denom: number, delta: number) => void;
}

const DenominationCard = ({
  denom,
  count,
  isCoin = false,
  onChangeCount,
  onStep,
}: DenominationCardProps) => {
  const isActive = count > 0;
  const subtotal = denom * count;

  const activeTheme = isCoin
    ? 'border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/40'
    : 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/60 dark:bg-indigo-950/40';
  const badgeTheme = isCoin
    ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-700'
    : 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-700';

  return (
    <div
      className={`rounded-xl border px-2.5 py-2 transition-colors ${
        isActive
          ? activeTheme
          : 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5 mb-1.5">
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-black border ${
            isActive
              ? badgeTheme
              : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600'
          }`}
        >
          {denom} دج
        </span>
        {isActive && (
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300" dir="ltr">
            = {subtotal} دج
          </span>
        )}
      </div>

      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => onStep(denom, -1)}
          disabled={count <= 0}
          aria-label={`إنقاص فئة ${denom} دج`}
          className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-slate-600 dark:text-slate-300 transition-colors"
        >
          <Minus size={14} />
        </button>

        <input
          type="text"
          inputMode="numeric"
          dir="ltr"
          aria-label={`فئة ${denom} دج`}
          placeholder="0"
          value={count > 0 ? String(count) : ''}
          onFocus={e => e.target.select()}
          onChange={e => onChangeCount(denom, parseCountInput(e.target.value))}
          className="w-full min-w-0 h-8 text-center font-bold text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg outline-none focus:border-indigo-500 text-slate-800 dark:text-slate-100"
        />

        <button
          type="button"
          onClick={() => onStep(denom, 1)}
          aria-label={`زيادة فئة ${denom} دج`}
          className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:border-indigo-300 dark:hover:border-indigo-600 flex items-center justify-center text-slate-700 dark:text-slate-200 transition-colors"
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
};

interface ShiftCloseModalBodyProps {
  onClose: () => void;
  onCloseShift: (closingCash: number) => void | Promise<unknown>;
  shiftData: NonNullable<ShiftCloseModalProps['shiftData']>;
  serverError?: string | null;
  initialCash: number;
  isSubmitting: boolean;
}

const ShiftCloseModalBody = ({
  onClose,
  onCloseShift,
  shiftData,
  serverError,
  initialCash,
  isSubmitting,
}: ShiftCloseModalBodyProps) => {
  const prefKey = useMemo(() => getDenomPrefKey(shiftData), [shiftData]);

  const [numpadOpen, setNumpadOpen] = useState(false);
  const [closingCash, setClosingCash] = useState<number>(initialCash);
  const [manualInputStr, setManualInputStr] = useState<string>(() =>
    initialCash === 0 ? '0' : String(initialCash)
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showDenomCounter, setShowDenomCounter] = useState<boolean>(() =>
    readDenomPreference(prefKey)
  );
  const [denomCounts, setDenomCounts] = useState<DenomCounts>(createEmptyDenomCounts);
  const [looseCoinsStr, setLooseCoinsStr] = useState<string>('');
  const [looseCoinsDzd, setLooseCoinsDzd] = useState<number>(0);
  const [hasManualOverride, setHasManualOverride] = useState<boolean>(() => initialCash !== 0);
  const [isCounterSynced, setIsCounterSynced] = useState<boolean>(() => initialCash === 0);
  const [localSubmitting, setLocalSubmitting] = useState(false);

  const effectiveSubmitting = isSubmitting || localSubmitting;

  useEffect(() => {
    if (numpadOpen || effectiveSubmitting) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [numpadOpen, effectiveSubmitting, onClose]);

  const banknotesCents = useMemo(
    () => computeGroupCents(ALGERIAN_BANKNOTES, denomCounts),
    [denomCounts]
  );
  const coinsAndLooseCents = useMemo(
    () => computeGroupCents(ALGERIAN_COINS, denomCounts) + Math.round(looseCoinsDzd * 100),
    [denomCounts, looseCoinsDzd]
  );
  const counterTotalCents = banknotesCents + coinsAndLooseCents;
  const counterTotalDzd = counterTotalCents / 100;
  const banknotesDzd = banknotesCents / 100;
  const coinsAndLooseDzd = coinsAndLooseCents / 100;

  const hasCounterActivity =
    counterTotalCents > 0 ||
    looseCoinsStr.trim() !== '' ||
    ALGERIAN_DENOMINATIONS.some(d => (denomCounts[d] || 0) > 0);

  const handleToggleDenomCounter = () => {
    setShowDenomCounter(prev => {
      const next = !prev;
      writeDenomPreference(prefKey, next);
      return next;
    });
  };

  const syncManualFromCounter = (nextCounts: DenomCounts, nextLooseDzd: number) => {
    const totalDzd = computeCounterCents(nextCounts, nextLooseDzd) / 100;
    if (isCounterSynced || (closingCash === 0 && !hasManualOverride)) {
      setClosingCash(totalDzd);
      setManualInputStr(String(totalDzd));
      setValidationError(validateClosingCash(totalDzd));
      setIsCounterSynced(true);
      setHasManualOverride(false);
    }
  };

  const handleDenomChange = (denom: number, count: number) => {
    const safeCount = Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
    const nextCounts = { ...denomCounts, [denom]: safeCount };
    setDenomCounts(nextCounts);
    syncManualFromCounter(nextCounts, looseCoinsDzd);
  };

  const handleDenomStep = (denom: number, delta: number) => {
    const nextCount = Math.max(0, (denomCounts[denom] || 0) + delta);
    handleDenomChange(denom, nextCount);
  };

  const handleLooseCoinsChange = (raw: string) => {
    const normalized = normalizeArabicNumerals(raw).replace(/،/g, '.').replace(/,/g, '.').trim();
    if (normalized === '') {
      setLooseCoinsStr('');
      setLooseCoinsDzd(0);
      syncManualFromCounter(denomCounts, 0);
      return;
    }

    if (normalized === '.') {
      setLooseCoinsStr('0.');
      setLooseCoinsDzd(0);
      syncManualFromCounter(denomCounts, 0);
      return;
    }

    if (!/^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(normalized)) {
      return;
    }

    setLooseCoinsStr(normalized);
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return;
    }
    setLooseCoinsDzd(parsed);
    syncManualFromCounter(denomCounts, parsed);
  };

  const handleManualCashChange = (raw: string) => {
    const normalized = normalizeArabicNumerals(raw).replace(/،/g, '.').replace(/,/g, '.');
    setManualInputStr(normalized);

    const parsed = parseCashInput(normalized);
    setClosingCash(parsed);
    setValidationError(validateClosingCash(parsed));

    if (Number.isFinite(parsed)) {
      const parsedCents = Math.round(parsed * 100);
      if (parsedCents === counterTotalCents) {
        setIsCounterSynced(true);
        setHasManualOverride(false);
      } else {
        setIsCounterSynced(false);
        setHasManualOverride(parsed !== 0 || hasCounterActivity);
      }
    } else {
      setIsCounterSynced(false);
      setHasManualOverride(true);
    }
  };

  const handleNumpadConfirm = (value: number) => {
    setClosingCash(value);
    setManualInputStr(String(value));
    setValidationError(validateClosingCash(value));
    const valueCents = Math.round(value * 100);
    if (valueCents === counterTotalCents) {
      setIsCounterSynced(true);
      setHasManualOverride(false);
    } else {
      setIsCounterSynced(false);
      setHasManualOverride(value !== 0 || hasCounterActivity);
    }
    setNumpadOpen(false);
  };

  const handleApplyCounterTotal = () => {
    setClosingCash(counterTotalDzd);
    setManualInputStr(String(counterTotalDzd));
    setValidationError(validateClosingCash(counterTotalDzd));
    setIsCounterSynced(true);
    setHasManualOverride(false);
  };

  const handleResetCounter = () => {
    const emptyCounts = createEmptyDenomCounts();
    setDenomCounts(emptyCounts);
    setLooseCoinsStr('');
    setLooseCoinsDzd(0);
    if (isCounterSynced) {
      setClosingCash(0);
      setManualInputStr('0');
      setValidationError(null);
      setHasManualOverride(false);
    } else if (Math.round(closingCash * 100) === 0) {
      setIsCounterSynced(true);
      setHasManualOverride(false);
    }
  };

  const handleConfirm = () => {
    if (effectiveSubmitting) return;
    const err = validateClosingCash(closingCash);
    if (err) {
      setValidationError(err);
      return;
    }
    const maybePromise = onCloseShift(closingCash);
    if (maybePromise && typeof (maybePromise as Promise<unknown>).finally === 'function') {
      setLocalSubmitting(true);
      Promise.resolve(maybePromise)
        .catch(() => {
          // Caller manages error state; prevent unhandled rejection from modal promise tracking
        })
        .finally(() => setLocalSubmitting(false));
    }
  };

  const displayClosingCash = Number.isFinite(closingCash) ? closingCash : 0;
  const showMismatchBanner = !isCounterSynced && hasCounterActivity && Number.isFinite(closingCash);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] flex flex-col overflow-hidden pos-modal-container border border-transparent dark:border-slate-800">
        <div className="p-6 pb-3 shrink-0">
          <h2 className="text-2xl font-black text-rose-600 dark:text-rose-500 mb-2">
            إغلاق الوردية (Z-Report)
          </h2>
          <p className="text-slate-500 dark:text-slate-400 text-sm">
            أدخل النقد الفعلي مباشرة للإغلاق السريع، أو استعن بحاسبة الفئات اختيارياً عند الجرد
            المفصّل.
          </p>

          {(validationError || serverError) && (
            <div className="mt-4 p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm font-bold rounded-xl text-center">
              {validationError || serverError}
            </div>
          )}
        </div>

        <div className="px-6 py-2 overflow-y-auto flex-1">
          <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl mb-4 border border-slate-100 dark:border-slate-800">
            <div className="flex justify-between text-sm mb-2">
              <span className="text-slate-500 dark:text-slate-400">تاريخ الفتح:</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {new Date(shiftData.openedAt).toLocaleString('ar-DZ')}
              </span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-slate-500 dark:text-slate-400">المبلغ الافتتاحي:</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">
                {formatDZDPlain(
                  Math.round((shiftData.openingCashCents ?? shiftData.openingCash ?? 0) / 100)
                )}{' '}
                دج
              </span>
            </div>
          </div>

          <div className="mb-4">
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <label
                htmlFor="shift-closing-cash-input"
                className="block text-sm font-bold text-slate-700 dark:text-slate-200"
              >
                النقد الفعلي في الدرج (دج)
              </label>
              <button
                type="button"
                aria-expanded={showDenomCounter}
                onClick={handleToggleDenomCounter}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                  showDenomCounter
                    ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
                    : 'bg-slate-50 dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 border-slate-200 dark:border-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 hover:border-indigo-200 dark:hover:border-indigo-700'
                }`}
              >
                <Calculator size={14} />
                <span>{showDenomCounter ? 'إخفاء حاسبة الفئات' : 'حاسبة الأوراق النقدية'}</span>
                {!showDenomCounter && counterTotalCents > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-black">
                    {counterTotalDzd} دج
                  </span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setNumpadOpen(true)}
              className="w-full h-16 bg-slate-50 dark:bg-slate-800/80 border-2 border-slate-200 dark:border-slate-700 rounded-xl text-3xl font-black text-slate-800 dark:text-slate-100 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition-colors flex items-center justify-center mb-2.5"
            >
              {displayClosingCash} دج
            </button>

            <input
              id="shift-closing-cash-input"
              type="text"
              inputMode="decimal"
              dir="ltr"
              aria-label="إدخال النقد الفعلي (دج)"
              value={manualInputStr}
              placeholder="0"
              onFocus={e => e.target.select()}
              onChange={e => handleManualCashChange(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-base font-bold text-slate-800 dark:text-slate-100 focus:border-indigo-500 outline-none"
            />
          </div>

          {showDenomCounter && (
            <div
              data-testid="denomination-counter"
              className="mb-5 p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  عدّ الفئات النقدية الجزائرية (اختياري)
                </span>
                <button
                  type="button"
                  aria-label="تصفير العدّاد"
                  disabled={!hasCounterActivity}
                  onClick={handleResetCounter}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <RotateCcw size={12} />
                  <span>تصفير العدّاد</span>
                </button>
              </div>

              {showMismatchBanner && (
                <div
                  data-testid="counter-mismatch-banner"
                  className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2 flex-wrap"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                    <AlertTriangle
                      size={14}
                      className="shrink-0 text-amber-600 dark:text-amber-400"
                    />
                    <span>
                      {`مجموع العدّاد (${counterTotalDzd} دج) يختلف عن المبلغ المدخل (${displayClosingCash} دج)`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyCounterTotal}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors"
                  >
                    <Check size={12} />
                    <span>اعتماد مجموع العدّاد</span>
                  </button>
                </div>
              )}

              {/* الأوراق النقدية */}
              <div>
                <div className="flex items-center gap-1.5 text-xs font-black text-indigo-800 dark:text-indigo-300 mb-2">
                  <Banknote size={14} />
                  <span>الأوراق النقدية</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {ALGERIAN_BANKNOTES.map(denom => (
                    <DenominationCard
                      key={denom}
                      denom={denom}
                      count={denomCounts[denom] || 0}
                      onChangeCount={handleDenomChange}
                      onStep={handleDenomStep}
                    />
                  ))}
                </div>
              </div>

              {/* القطع المعدنية والفكة */}
              <div>
                <div className="flex items-center gap-1.5 text-xs font-black text-amber-800 dark:text-amber-300 mb-2">
                  <Coins size={14} />
                  <span>القطع المعدنية والفكة</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALGERIAN_COINS.map(denom => (
                    <DenominationCard
                      key={denom}
                      denom={denom}
                      count={denomCounts[denom] || 0}
                      isCoin
                      onChangeCount={handleDenomChange}
                      onStep={handleDenomStep}
                    />
                  ))}

                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 px-2.5 py-2 flex flex-col justify-between">
                    <label
                      htmlFor="loose-coins-input"
                      className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block"
                    >
                      فكة إضافية (دج)
                    </label>
                    <input
                      id="loose-coins-input"
                      type="text"
                      inputMode="decimal"
                      dir="ltr"
                      aria-label="فكة إضافية (دج)"
                      placeholder="0"
                      value={looseCoinsStr}
                      onFocus={e => e.target.select()}
                      onChange={e => handleLooseCoinsChange(e.target.value)}
                      className="w-full h-8 px-2 text-center font-bold text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg outline-none focus:border-amber-500 text-slate-800 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* ملخص مجموع العدّاد */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs flex-wrap">
                <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300 font-bold">
                  <span>الأوراق: {banknotesDzd} دج</span>
                  <span>القطع: {coinsAndLooseDzd} دج</span>
                </div>
                <div
                  className="font-black text-indigo-700 dark:text-indigo-300"
                  data-testid="denomination-counter-total"
                >
                  مجموع العدّاد: {counterTotalDzd} دج
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 flex gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={effectiveSubmitting}
            className="flex-1 h-12 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 font-bold rounded-xl"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={effectiveSubmitting}
            className="flex-1 h-12 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-lg shadow-rose-600/30"
          >
            {effectiveSubmitting ? 'جارٍ الإغلاق...' : 'إغلاق الوردية'}
          </button>
        </div>
      </div>

      {numpadOpen && (
        <NumpadModal
          isOpen={true}
          onClose={() => setNumpadOpen(false)}
          title="النقد في الدرج (دج)"
          initialValue={displayClosingCash >= 0 ? displayClosingCash : 0}
          presets={[0, 5000, 10000, 20000, 50000]}
          presetUnit="دج"
          onConfirm={handleNumpadConfirm}
        />
      )}
    </div>
  );
};

export const ShiftCloseModal = ({
  isOpen,
  onClose,
  onCloseShift,
  shiftData,
  serverError,
  initialCash = 0,
  isSubmitting = false,
}: ShiftCloseModalProps) => {
  if (!isOpen || !shiftData) return null;

  const shiftKey = `${String(shiftData.id ?? shiftData.openedAt ?? 'active')}-${initialCash}`;

  return (
    <ShiftCloseModalBody
      key={shiftKey}
      onClose={onClose}
      onCloseShift={onCloseShift}
      shiftData={shiftData}
      serverError={serverError}
      initialCash={initialCash}
      isSubmitting={isSubmitting}
    />
  );
};
