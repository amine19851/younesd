import { useState, useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';

/**
 * usePersistedState — identical to useState but backed by localStorage.
 * Data survives page refresh and network drops.
 *
 * @param key      localStorage key (must be unique per usage)
 * @param initial  Fallback value if nothing is stored yet
 */
export function usePersistedState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        return JSON.parse(raw) as T;
      }
    } catch {
      // Corrupt JSON – silently fall back
    }
    return initial;
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Storage quota exceeded – silently ignore
    }
  }, [key, state]);

  return [state, setState];
}
