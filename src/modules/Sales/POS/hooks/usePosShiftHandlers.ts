import { useCallback } from 'react';
import { ShiftsAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';
import type { ZReportData } from '../components/ZReportModal';

interface ShiftState {
  id: string;
  cashier: string;
  openedAt: string;
  openingCash: number;
  openingCashCents?: number;
  [key: string]: unknown;
}

interface UsePosShiftHandlersParams {
  cashierFullName: string;
  currentShift: ShiftState | null;
  setCurrentShift: (shift: ShiftState | null) => void;
  isShiftOpening: boolean;
  setIsShiftOpening: (v: boolean) => void;
  setIsShiftOpenModalOpen: (v: boolean) => void;
  isShiftClosing: boolean;
  setIsShiftClosing: (v: boolean) => void;
  setIsShiftCloseModalOpen: (v: boolean) => void;
  setShiftCloseError: (msg: string | null) => void;
  setZReport: (report: ZReportData | null) => void;
}

export function usePosShiftHandlers({
  cashierFullName,
  currentShift,
  setCurrentShift,
  isShiftOpening,
  setIsShiftOpening,
  setIsShiftOpenModalOpen,
  isShiftClosing,
  setIsShiftClosing,
  setIsShiftCloseModalOpen,
  setShiftCloseError,
  setZReport,
}: UsePosShiftHandlersParams) {
  const handleOpenShift = useCallback(
    async (cash: number) => {
      if (isShiftOpening) return;
      setIsShiftOpening(true);
      try {
        const res = await ShiftsAPI.openShift(cashierFullName, cash);
        if (res?.ok) {
          const openingCents = Math.round(cash * 100);
          setCurrentShift({
            id: res.shiftId as string,
            cashier: cashierFullName,
            openedAt: new Date().toISOString(),
            openingCash: openingCents,
            openingCashCents: openingCents,
          });
          setIsShiftOpenModalOpen(false);
        } else {
          notify.error('فشل فتح الوردية: ' + (res?.error || res?.code || 'خطأ غير معروف'));
        }
      } catch {
        notify.error('حدث خطأ أثناء فتح الوردية');
      } finally {
        setIsShiftOpening(false);
      }
    },
    [cashierFullName, isShiftOpening, setCurrentShift, setIsShiftOpening, setIsShiftOpenModalOpen]
  );

  const currentShiftId = currentShift?.id;

  const handleCloseShift = useCallback(
    (cash: number) => {
      if (!currentShiftId || isShiftClosing) return;
      setIsShiftClosing(true);
      setShiftCloseError(null);
      void (async () => {
        try {
          try {
            const outboxMod = await import('../../../../db/outbox');
            if (typeof outboxMod.flushOutbox === 'function') {
              await outboxMod.flushOutbox();
            }
            if (typeof outboxMod.pendingCount === 'function') {
              const stillPending = await outboxMod.pendingCount();
              if (stillPending > 0) {
                const msg = `توجد ${stillPending} عمليات غير مزامنة في صندوق الإرسال. يرجى استعادة الاتصال أو مزامنتها قبل إغلاق الوردية لضمان دقة التقرير المالي (Z-Report).`;
                posSounds.playError();
                setShiftCloseError(msg);
                notify.error(msg);
                return;
              }
            }
          } catch {
            // ignore if outbox is unavailable in restricted mocks
          }

          const res = await ShiftsAPI.closeShift(currentShiftId, cash);
          if (res?.success && res.zReport) {
            posSounds.playSuccess();
            setZReport(res.zReport as ZReportData);
            setCurrentShift(null);
            setIsShiftCloseModalOpen(false);
            setShiftCloseError(null);
          } else {
            posSounds.playError();
            const errMsg = String(res?.error || res?.code || 'فشل إغلاق الوردية');
            setShiftCloseError(errMsg);
            notify.error('فشل إغلاق الوردية: ' + errMsg);
          }
        } catch (err: unknown) {
          posSounds.playError();
          const errObj = err as { payload?: { code?: unknown }; message?: unknown };
          const errMsg = String(errObj?.payload?.code || errObj?.message || 'فشل إغلاق الوردية');
          setShiftCloseError(errMsg);
          notify.error('فشل إغلاق الوردية: ' + errMsg);
        } finally {
          setIsShiftClosing(false);
        }
      })();
    },
    [
      currentShiftId,
      isShiftClosing,
      setCurrentShift,
      setIsShiftCloseModalOpen,
      setIsShiftClosing,
      setShiftCloseError,
      setZReport,
    ]
  );

  return { handleOpenShift, handleCloseShift };
}
