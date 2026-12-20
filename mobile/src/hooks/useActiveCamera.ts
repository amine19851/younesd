import { useCallback, useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { disableScannerKeepAwake, enableScannerKeepAwake } from '../utils/keepAwake';

export const DEFAULT_CAMERA_MOUNT_DELAY_MS = 220;

export interface UseActiveCameraOptions {
  enabled?: boolean;
  delayMs?: number;
  keepAwakeTag?: string;
  onDeactivate?: () => void;
}

/**
 * Coordinates Android Camera2 lifecycle across tabs and modals:
 * - starts unmounted (`false`), mounts after `delayMs` (220ms default) only when screen is focused & AppState is active
 * - immediately unmounts (`false`) on tab blur or app background so sibling screens never hit `ERROR_CAMERA_IN_USE`
 * - manages an independent screen-scoped keep-awake tag
 */
export function useActiveCamera(options: UseActiveCameraOptions = {}) {
  const {
    enabled = true,
    delayMs = DEFAULT_CAMERA_MOUNT_DELAY_MS,
    keepAwakeTag,
    onDeactivate,
  } = options;
  const [isScreenFocused, setIsScreenFocused] = useState(false);
  const [isAppActive, setIsAppActive] = useState<boolean>(AppState.currentState === 'active');
  const [delayReady, setDelayReady] = useState(false);

  const canMountCamera = enabled && isScreenFocused && isAppActive;

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      return () => {
        setIsScreenFocused(false);
        setDelayReady(false);
        onDeactivate?.();
      };
    }, [onDeactivate])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const active = nextState === 'active';
      setIsAppActive(active);
      if (!active) {
        setDelayReady(false);
        onDeactivate?.();
      }
    });
    return () => {
      sub.remove();
    };
  }, [onDeactivate]);

  useEffect(() => {
    if (!canMountCamera) {
      if (keepAwakeTag) {
        void disableScannerKeepAwake(keepAwakeTag);
      }
      return;
    }

    if (keepAwakeTag) {
      void enableScannerKeepAwake(keepAwakeTag);
    }

    const timer = setTimeout(() => {
      setDelayReady(true);
    }, Math.max(0, delayMs));

    return () => {
      clearTimeout(timer);
      setDelayReady(false);
      if (keepAwakeTag) {
        void disableScannerKeepAwake(keepAwakeTag);
      }
    };
  }, [canMountCamera, delayMs, keepAwakeTag]);

  return {
    cameraActive: canMountCamera && delayReady,
    isScreenFocused,
    isAppActive,
  };
}
