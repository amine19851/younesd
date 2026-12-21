import { useCallback, useEffect, useId, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { disableScannerKeepAwake, enableScannerKeepAwake } from '../utils/keepAwake';

/**
 * Android Camera2 HAL (especially ColorOS / Realme UI on Snapdragon 680) needs ~320-360ms
 * to release SurfaceTexture / BufferQueue buffers cleanly between screen/modal transitions.
 */
export const DEFAULT_CAMERA_MOUNT_DELAY_MS = 320;
export const CAMERA_HANDOFF_COOLDOWN_MS = 260;

type CameraLeaseListener = () => void;

let activeLeaseOwnerId: string | null = null;
let lastLeaseReleasedAt = 0;
const leaseListeners = new Set<CameraLeaseListener>();

function notifyCameraLeaseListeners() {
  for (const fn of leaseListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function getActiveCameraLeaseOwnerForTests(): string | null {
  return activeLeaseOwnerId;
}

export function resetCameraLeaseStateForTests(): void {
  activeLeaseOwnerId = null;
  lastLeaseReleasedAt = 0;
  leaseListeners.clear();
}

function tryAcquireCameraLease(ownerId: string): { acquired: boolean; waitMs: number } {
  if (activeLeaseOwnerId && activeLeaseOwnerId !== ownerId) {
    return { acquired: false, waitMs: CAMERA_HANDOFF_COOLDOWN_MS };
  }
  const sinceLastRelease = Date.now() - lastLeaseReleasedAt;
  if (
    activeLeaseOwnerId === null &&
    lastLeaseReleasedAt > 0 &&
    sinceLastRelease < CAMERA_HANDOFF_COOLDOWN_MS
  ) {
    return {
      acquired: false,
      waitMs: Math.max(40, CAMERA_HANDOFF_COOLDOWN_MS - sinceLastRelease),
    };
  }
  activeLeaseOwnerId = ownerId;
  return { acquired: true, waitMs: 0 };
}

function releaseCameraLease(ownerId: string): void {
  if (activeLeaseOwnerId === ownerId) {
    activeLeaseOwnerId = null;
    lastLeaseReleasedAt = Date.now();
    notifyCameraLeaseListeners();
  }
}

export interface UseActiveCameraOptions {
  enabled?: boolean;
  delayMs?: number;
  keepAwakeTag?: string;
  onDeactivate?: () => void;
}

/**
 * Coordinates Android Camera2 lifecycle across tabs and modals with a global mutual-exclusion lease:
 * - guarantees at most ONE `<CameraView>` is mounted across the entire app at any instant
 * - enforces a hardware handoff cooldown (`CAMERA_HANDOFF_COOLDOWN_MS`) after a previous camera releases
 * - immediately unmounts (`false`) and releases the lease on tab blur, modal close, or app backgrounding
 * - manages an independent screen-scoped keep-awake tag
 */
export function useActiveCamera(options: UseActiveCameraOptions = {}) {
  const {
    enabled = true,
    delayMs = DEFAULT_CAMERA_MOUNT_DELAY_MS,
    keepAwakeTag,
    onDeactivate,
  } = options;
  const ownerId = useId();
  const [isScreenFocused, setIsScreenFocused] = useState(false);
  const [isAppActive, setIsAppActive] = useState<boolean>(AppState.currentState === 'active');
  const [leaseGranted, setLeaseGranted] = useState(false);

  const canMountCamera = enabled && isScreenFocused && isAppActive;

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      return () => {
        setIsScreenFocused(false);
        setLeaseGranted(false);
        releaseCameraLease(ownerId);
        onDeactivate?.();
      };
    }, [onDeactivate, ownerId])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const active = nextState === 'active';
      setIsAppActive(active);
      if (!active) {
        setLeaseGranted(false);
        releaseCameraLease(ownerId);
        onDeactivate?.();
      }
    });
    return () => {
      sub.remove();
    };
  }, [onDeactivate, ownerId]);

  useEffect(() => {
    if (!canMountCamera) {
      releaseCameraLease(ownerId);
      if (keepAwakeTag) {
        void disableScannerKeepAwake(keepAwakeTag);
      }
      return;
    }

    if (keepAwakeTag) {
      void enableScannerKeepAwake(keepAwakeTag);
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const attemptAcquire = (extraDelay: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (cancelled) return;
        const res = tryAcquireCameraLease(ownerId);
        if (res.acquired) {
          setLeaseGranted(true);
        } else {
          setLeaseGranted(false);
          attemptAcquire(res.waitMs);
        }
      }, Math.max(0, extraDelay));
    };

    const onLeaseChange = () => {
      if (!cancelled && activeLeaseOwnerId === null) {
        attemptAcquire(CAMERA_HANDOFF_COOLDOWN_MS);
      }
    };
    leaseListeners.add(onLeaseChange);

    attemptAcquire(delayMs);

    return () => {
      cancelled = true;
      leaseListeners.delete(onLeaseChange);
      if (timer) clearTimeout(timer);
      setLeaseGranted(false);
      releaseCameraLease(ownerId);
      if (keepAwakeTag) {
        void disableScannerKeepAwake(keepAwakeTag);
      }
    };
  }, [canMountCamera, delayMs, keepAwakeTag, ownerId]);

  return {
    cameraActive: canMountCamera && leaseGranted,
    isScreenFocused,
    isAppActive,
  };
}
