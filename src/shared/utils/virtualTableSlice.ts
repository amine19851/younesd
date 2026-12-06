import type { VirtualItem } from '@tanstack/react-virtual';

export interface VirtualTableSlice {
  indices: number[];
  paddingTop: number;
  paddingBottom: number;
}

/**
 * Computes rendered row indices and spacer heights for HTML `<table>` virtualization.
 * Falls back to a bounded initial viewport slice when `virtualItems` is empty
 * (e.g., before layout measurement or in zero-height jsdom test environments).
 */
export function resolveVirtualTableSlice(
  totalCount: number,
  virtualItems: VirtualItem[],
  totalSize: number,
  estimatedRowHeight: number,
  fallbackWindow = 30
): VirtualTableSlice {
  if (totalCount <= 0) {
    return { indices: [], paddingTop: 0, paddingBottom: 0 };
  }

  if (virtualItems.length > 0) {
    return {
      indices: virtualItems.map(v => v.index),
      paddingTop: virtualItems[0]!.start,
      paddingBottom: Math.max(0, totalSize - virtualItems[virtualItems.length - 1]!.end),
    };
  }

  const windowSize = Math.min(totalCount, Math.max(1, fallbackWindow));
  const indices: number[] = [];
  for (let i = 0; i < windowSize; i++) {
    indices.push(i);
  }
  return {
    indices,
    paddingTop: 0,
    paddingBottom: Math.max(0, (totalCount - windowSize) * estimatedRowHeight),
  };
}
