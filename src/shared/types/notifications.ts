export type NotificationSeverity = 'success' | 'error' | 'warning' | 'info';

export type NotificationCategory =
  | 'general'
  | 'low_stock'
  | 'inventory'
  | 'sync'
  | 'system'
  | 'mobile_ocr'
  | 'mobile_receipts'
  | 'mobile_warehouse'
  | 'mobile_counts'
  | 'mobile_ghosts';

export type NotificationStatus = 'open' | 'acknowledged' | 'resolved';

export interface AppNotification {
  id: string;
  severity: NotificationSeverity;
  category: NotificationCategory;
  title?: string;
  message: string;
  meta?: Record<string, unknown>;
  status?: NotificationStatus;
  dedupKey?: string;
  createdAt: string;
}
