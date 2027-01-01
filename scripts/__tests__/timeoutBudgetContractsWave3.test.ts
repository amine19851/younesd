// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function readUtf8(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function extractNumericTimeout(
  source: string,
  anchor: string,
  pattern = /timeoutMs:\s*(\d+)/,
  windowChars = 1500
): number {
  const idx = source.indexOf(anchor);
  expect(idx, `Missing anchor "${anchor}"`).toBeGreaterThan(-1);
  const slice = source.slice(idx, idx + windowChars);
  const match = slice.match(pattern);
  expect(match, `Missing timeout near "${anchor}"`).not.toBeNull();
  return Number(match![1]!.replace(/_/g, ''));
}

describe('TIMEOUT-BUILD-W3: End-to-End Client/Server/Mobile/IPC/HTTP Timeout Budget Contracts', () => {
  it('enforces client timeout >= server AI_TASK_PROFILES totalBudgetMs + 20000ms across Desktop & Mobile', () => {
    const { AI_TASK_PROFILES } = require(path.join(ROOT_DIR, 'server', 'services', 'aiService.js'));
    const clientSrc = readUtf8('src/api/client.ts');
    const aiInsightsSrc = readUtf8('src/modules/Reports/components/AIInsightsTab.tsx');
    const lowStockSrc = readUtf8('src/modules/Reports/components/LowStockRadar.tsx');
    const aiSettingsSrc = readUtf8('src/modules/Settings/pages/AiSettings.tsx');
    const systemRoutesSrc = readUtf8('server/routes/systemRoutes.js');
    const mobileSyncSrc = readUtf8('mobile/src/services/syncOperationsService.ts');

    const CLIENT_SAFETY_HEADROOM_MS = 20000;

    // 1. Multi-page & single-page OCR
    const scanInvoiceTimeout = extractNumericTimeout(clientSrc, "'/api/ocr/scan-invoice'");
    expect(scanInvoiceTimeout).toBeGreaterThanOrEqual(
      AI_TASK_PROFILES.ocr_multipage.totalBudgetMs + CLIENT_SAFETY_HEADROOM_MS
    );

    for (const singleOcrEndpoint of [
      "'/api/ocr/scan-expense'",
      "'/api/ocr/scan-product-label'",
      "'/api/ocr/scan-payment-slip'",
      "'/api/ocr/extract-date'",
    ]) {
      const t = extractNumericTimeout(clientSrc, singleOcrEndpoint);
      expect(t, `${singleOcrEndpoint} timeout`).toBeGreaterThanOrEqual(
        AI_TASK_PROFILES.ocr_single.totalBudgetMs + CLIENT_SAFETY_HEADROOM_MS
      );
    }

    // Mobile sendPhoneOcrInvoice (multi-page vs single-page)
    const mobileOcrIdx = mobileSyncSrc.indexOf("'/api/phone/ocr'");
    expect(mobileOcrIdx).toBeGreaterThan(-1);
    const mobileOcrSlice = mobileSyncSrc.slice(mobileOcrIdx, mobileOcrIdx + 1600);
    const mobileTimeoutMatch = mobileOcrSlice.match(
      /cleanImages\.length\s*>\s*1\s*\?\s*([\d_]+)\s*:\s*([\d_]+)/
    );
    expect(mobileTimeoutMatch).not.toBeNull();
    const mobileMultiMs = Number(mobileTimeoutMatch![1]!.replace(/_/g, ''));
    const mobileSingleMs = Number(mobileTimeoutMatch![2]!.replace(/_/g, ''));
    expect(mobileMultiMs).toBeGreaterThanOrEqual(
      AI_TASK_PROFILES.ocr_multipage.totalBudgetMs + CLIENT_SAFETY_HEADROOM_MS
    );
    expect(mobileSingleMs).toBeGreaterThanOrEqual(
      AI_TASK_PROFILES.ocr_single.totalBudgetMs + CLIENT_SAFETY_HEADROOM_MS
    );

    // 2. Interactive voice command
    const voiceTimeout = extractNumericTimeout(clientSrc, "'/api/voice-command'");
    expect(voiceTimeout).toBeGreaterThanOrEqual(
      AI_TASK_PROFILES.interactive.totalBudgetMs + CLIENT_SAFETY_HEADROOM_MS
    );

    // 3. Analytics & Predictive Restock (client wrappers + UI tabs)
    const analyticsMin = AI_TASK_PROFILES.analytics.totalBudgetMs + CLIENT_SAFETY_HEADROOM_MS;
    expect(extractNumericTimeout(clientSrc, "'/api/predictive-restock'")).toBeGreaterThanOrEqual(
      analyticsMin
    );
    expect(extractNumericTimeout(clientSrc, "'/api/phone/analytics'")).toBeGreaterThanOrEqual(
      analyticsMin
    );
    expect(
      extractNumericTimeout(aiInsightsSrc, "'/api/ai/financial-insights?refresh=1'")
    ).toBeGreaterThanOrEqual(analyticsMin);
    expect(
      extractNumericTimeout(lowStockSrc, '`/api/predictive-restock?mode=${mode}`')
    ).toBeGreaterThanOrEqual(analyticsMin);

    // 4. Gemini Test Connection alignment (client >= server + 10000ms)
    const testGeminiServerTimeout = extractNumericTimeout(
      systemRoutesSrc,
      "router.post('/settings/test-gemini'"
    );
    const testGeminiClientTimeout = extractNumericTimeout(
      aiSettingsSrc,
      "'/api/settings/test-gemini'"
    );
    expect(testGeminiServerTimeout).toBe(20000);
    expect(testGeminiClientTimeout).toBeGreaterThanOrEqual(testGeminiServerTimeout + 10000);
  });

  it('enforces Node HTTP server timeout hierarchy in server/index.js and Electron IPC auth helper timeout = 8000ms', () => {
    const serverIndexSrc = readUtf8('server/index.js');
    const keepAliveMatch = serverIndexSrc.match(/server\.keepAliveTimeout\s*=\s*(\d+)/);
    const headersMatch = serverIndexSrc.match(/server\.headersTimeout\s*=\s*(\d+)/);
    const requestMatch = serverIndexSrc.match(/server\.requestTimeout\s*=\s*(\d+)/);

    expect(keepAliveMatch).not.toBeNull();
    expect(headersMatch).not.toBeNull();
    expect(requestMatch).not.toBeNull();

    const keepAliveMs = Number(keepAliveMatch![1]);
    const headersMs = Number(headersMatch![1]);
    const requestMs = Number(requestMatch![1]);

    expect(keepAliveMs).toBe(65000);
    expect(headersMs).toBeGreaterThan(keepAliveMs);
    expect(requestMs).toBeGreaterThan(120000);

    const ipcHelperSrc = readUtf8('electron-ipc-auth-helper.cjs');
    const fetchSessionMatch = ipcHelperSrc.match(
      /function\s+fetchBackendSession\([\s\S]{0,160}timeoutMs\s*=\s*(\d+)/
    );
    const assertAdminMatch = ipcHelperSrc.match(
      /function\s+assertAdminIpcSession\([\s\S]{0,200}timeoutMs\s*=\s*(\d+)/
    );
    expect(fetchSessionMatch).not.toBeNull();
    expect(assertAdminMatch).not.toBeNull();
    expect(Number(fetchSessionMatch![1])).toBe(8000);
    expect(Number(assertAdminMatch![1])).toBe(8000);
  });

  it('prevents prepush-fast.mjs from double-running the 223-file server suite on normal pushes while keeping mobile typecheck & audit gate', () => {
    const prepushSrc = readUtf8('scripts/prepush-fast.mjs');
    expect(prepushSrc).toContain('isDocOrGovOnlyFile');
    expect(prepushSrc).toContain('npm run typecheck:mobile');
    expect(prepushSrc).toContain('mobile-audit-gate.mjs');
    expect(prepushSrc).toContain('audit-gate.js');
    expect(prepushSrc).toContain('if (isFullMode || fullSuiteTrigger.required)');
  });
});
