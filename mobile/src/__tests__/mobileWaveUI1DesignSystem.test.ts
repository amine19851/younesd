import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const asyncStorageData = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => asyncStorageData.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      asyncStorageData.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      asyncStorageData.delete(key);
    }),
  },
}));

vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));

import { getMobilePalette } from '../constants/palette';
import { FONT_FAMILY_ARABIC, TouchTarget, TypeScale } from '../constants/typography';
import { useSettingsStore } from '../store/settingsStore';
import { showMobileToast, useOutboxUiStore } from '../store/outboxUiStore';
import {
  enqueueOutboxEvent,
  getWarehouseOutboxPendingCount,
  markOutboxEventsSynced,
  registerMobileDatabaseDriver,
  resetMobileDatabaseInitState,
  type MobileDatabaseDriver,
} from '../db';

function createSqliteDriver(): MobileDatabaseDriver {
  const db = new DatabaseSync(':memory:');
  const driver: MobileDatabaseDriver = {
    execAsync: async sql => {
      db.exec(sql);
    },
    runAsync: async (sql, params = []) => {
      const stmt = db.prepare(sql);
      const res = stmt.run(...(params as Array<string | number | null>));
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowId: Number(res.lastInsertRowid ?? 0),
      };
    },
    getFirstAsync: async <T,>(sql: string, params = []) => {
      const stmt = db.prepare(sql);
      return (stmt.get(...(params as Array<string | number | null>)) as T | undefined) ?? null;
    },
    getAllAsync: async <T,>(sql: string, params = []) => {
      const stmt = db.prepare(sql);
      return stmt.all(...(params as Array<string | number | null>)) as T[];
    },
    withExclusiveTransactionAsync: async fn => {
      db.exec('BEGIN IMMEDIATE');
      try {
        await fn(driver);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
  return driver;
}

describe('Wave UI-1 Design System, Offline Fonts, Theme & Outbox Badge Isolation', () => {
  beforeEach(() => {
    asyncStorageData.clear();
    useOutboxUiStore.setState({ outboxRevision: 0, toast: null });
    useSettingsStore.setState({
      serverUrl: 'http://192.168.1.50:3000',
      apiToken: 'tok-test',
      deviceId: 'dev-ui1',
      themePreference: 'system',
      hapticsEnabled: true,
    });
  });

  it('ships offline IBM Plex Sans Arabic fonts and configures expo-font + resize keyboard in app.json', () => {
    const mobileRoot = path.resolve(__dirname, '../..');
    const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
    expect(appJson.expo.android.softwareKeyboardLayoutMode).toBe('resize');

    const fontPlugin = appJson.expo.plugins.find(
      (p: unknown) => Array.isArray(p) && p[0] === 'expo-font'
    );
    expect(fontPlugin).toBeTruthy();

    for (const file of [
      'IBMPlexSansArabic-Regular.ttf',
      'IBMPlexSansArabic-Medium.ttf',
      'IBMPlexSansArabic-SemiBold.ttf',
      'IBMPlexSansArabic-Bold.ttf',
    ]) {
      const fullPath = path.join(mobileRoot, 'assets/fonts', file);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(100_000);
    }

    expect(FONT_FAMILY_ARABIC).toBe('IBMPlexSansArabic');
    expect(TouchTarget.min).toBeGreaterThanOrEqual(44);
    expect(TypeScale.display.fontFamily).toBe(FONT_FAMILY_ARABIC);
  });

  it('extends palette tokens while preserving core light/dark color contracts', () => {
    const light = getMobilePalette('light');
    const dark = getMobilePalette('dark');
    expect(light.bg).toBe('#f8fafc');
    expect(light.surface).toBe('#ffffff');
    expect(light.text).toBe('#0f172a');
    expect(light.tabPillBg).toBeTruthy();
    expect(dark.bg).toBe('#09090b');
    expect(dark.surface).toBe('#18181b');
    expect(dark.text).toBe('#f4f4f5');
    expect(dark.surfaceElevated).toBeTruthy();
  });

  it('persists themePreference and hapticsEnabled cleanly in settingsStore without losing them on clearSettings', () => {
    useSettingsStore.getState().setThemePreference('dark');
    useSettingsStore.getState().setHapticsEnabled(false);
    expect(useSettingsStore.getState().themePreference).toBe('dark');
    expect(useSettingsStore.getState().hapticsEnabled).toBe(false);

    useSettingsStore.getState().clearSettings();
    expect(useSettingsStore.getState().serverUrl).toBeNull();
    expect(useSettingsStore.getState().themePreference).toBe('dark');
    expect(useSettingsStore.getState().hapticsEnabled).toBe(false);
  });

  it('counts only warehouse outbox events (no double-count with inventory_count) and bumps revision', async () => {
    resetMobileDatabaseInitState();
    registerMobileDatabaseDriver(createSqliteDriver());

    const revBefore = useOutboxUiStore.getState().outboxRevision;
    await enqueueOutboxEvent({
      eventId: 'cnt-1',
      entityType: 'inventory_count',
      entityId: '6130001',
      action: 'UPSERT',
      payload: { quantity: 3 },
    });
    await enqueueOutboxEvent({
      eventId: 'trf-1',
      entityType: 'transfer',
      entityId: '6130001',
      action: 'INSERT',
      payload: { requestedQty: 2 },
    });
    await enqueueOutboxEvent({
      eventId: 'rcv-1',
      entityType: 'receiving',
      entityId: 'po-1',
      action: 'INSERT',
      payload: { items: [] },
    });

    expect(useOutboxUiStore.getState().outboxRevision).toBeGreaterThan(revBefore);
    // Only transfer + receiving = 2 (inventory_count is excluded so Review & Warehouse badges never double-count)
    expect(await getWarehouseOutboxPendingCount()).toBe(2);

    await markOutboxEventsSynced(['trf-1']);
    expect(await getWarehouseOutboxPendingCount()).toBe(1);
  });

  it('manages non-blocking Toast notifications via outboxUiStore', () => {
    const id = showMobileToast({
      message: 'تمت الإضافة بنجاح',
      tone: 'success',
      actionLabel: 'تراجع',
    });
    expect(useOutboxUiStore.getState().toast?.id).toBe(id);
    expect(useOutboxUiStore.getState().toast?.tone).toBe('success');
    useOutboxUiStore.getState().dismissToast(id);
    expect(useOutboxUiStore.getState().toast).toBeNull();
  });

  it('implements Wave UI-PRO-1 Obsidian Emerald Pro theme, Floating Scanner FAB, compact HUD with thumbnail & +12 carton, and offline desktop fonts', () => {
    const obsidian = getMobilePalette('dark', 'obsidian-emerald');
    expect(obsidian.bg).toBe('#090D16');
    expect(obsidian.surface).toBe('#111827');
    expect(obsidian.primary).toBe('#10B981');

    const nordic = getMobilePalette('light', 'nordic-daylight');
    const indigo = getMobilePalette('dark', 'royal-indigo');
    const tactile = getMobilePalette('dark', 'tactile-gloves');
    expect(nordic.bg).toBe('#F1F5F9');
    expect(indigo.primary).toBe('#6366F1');
    expect(tactile.bg).toBe('#09090B');
    expect(tactile.primary).toBe('#F59E0B');

    useSettingsStore.getState().setThemePreset('royal-indigo');
    expect(useSettingsStore.getState().themePreset).toBe('royal-indigo');
    useSettingsStore.getState().clearSettings();
    expect(useSettingsStore.getState().themePreset).toBe('royal-indigo');

    const mobileRoot = path.resolve(__dirname, '../..');
    const repoRoot = path.resolve(mobileRoot, '..');

    const tabsSrc = fs.readFileSync(path.join(mobileRoot, 'src/components/app-tabs.tsx'), 'utf8');
    expect(tabsSrc).toContain('FloatingScannerFab');
    expect(tabsSrc).toContain('initialRouteName="index"');

    const headerSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/scanner/ScannerTopHeader.tsx'),
      'utf8'
    );
    expect(headerSrc).toContain('toolsExpanded');

    const hudSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/scanner/ScannerHudCard.tsx'),
      'utf8'
    );
    expect(hudSrc).toContain('imageUrl');
    expect(hudSrc).toContain('[-1, 1, 6, 12]');

    for (const fontFile of [
      'IBMPlexSansArabic-Regular.ttf',
      'IBMPlexSansArabic-Medium.ttf',
      'IBMPlexSansArabic-SemiBold.ttf',
      'IBMPlexSansArabic-Bold.ttf',
    ]) {
      const desktopFont = path.join(repoRoot, 'public/fonts', fontFile);
      expect(fs.existsSync(desktopFont), `missing desktop offline font ${fontFile}`).toBe(true);
      expect(fs.statSync(desktopFont).size).toBeGreaterThan(100_000);
    }

    const desktopCss = fs.readFileSync(path.join(repoRoot, 'src/index.css'), 'utf8');
    expect(desktopCss).toContain("font-family: 'IBMPlexSansArabic'");
    expect(desktopCss).toContain('/fonts/IBMPlexSansArabic-Regular.ttf');
  });
});
