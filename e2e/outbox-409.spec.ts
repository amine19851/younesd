import { test, expect } from './fixtures';
import type { Request } from '@playwright/test';
import { E2E_API_PORT, E2E_API_URL } from './env';
import * as fs from 'fs';

interface OutboxItemSnapshot {
  id?: number | string;
  endpoint?: string;
  payload?: unknown;
  idempotencyKey?: string;
  status?: string;
  lastError?: string;
  retries?: number;
}

interface CapturedRequestData {
  url: string;
  method: string;
  idempotencyKey?: string;
  preResponseOutboxSnapshot: OutboxItemSnapshot | null;
}

const E2E_WEB_PORT = process.env.E2E_WEB_PORT || 5199;
const TEST_PIN = process.env.E2E_PASS || '482715';

let synthProductId: number;
const synthBarcode = `BAR409${Date.now().toString().slice(-6)}`;
const synthProductName = `TestProduct409`;
const depleteIdempotencyKey = `deplete-control-${Date.now()}`;

test.beforeAll(async ({ request }) => {
  // ── Step 0: Pre-flight Isolation Verification (Stop if any check fails) ──
  const dbDir = process.env.E2E_DB_DIR;
  if (!dbDir || !fs.existsSync(dbDir)) {
    throw new Error(`[ISOLATION FAILED] Dedicated DB directory does not exist: ${dbDir}`);
  }
  const isTmp = dbDir.toLowerCase().includes('temp') || dbDir.toLowerCase().includes('tmp');
  if (!isTmp) {
    throw new Error(
      `[ISOLATION FAILED] DB directory is not in a dedicated temp location: ${dbDir}`
    );
  }

  const apiPort = Number(E2E_API_PORT);
  const webPort = Number(E2E_WEB_PORT);
  if (apiPort === 3000 || webPort === 3000) {
    throw new Error('[ISOLATION FAILED] Test must never use production port 3000');
  }

  const parsedApiUrl = new URL(E2E_API_URL);
  if (parsedApiUrl.hostname !== 'localhost' && parsedApiUrl.hostname !== '127.0.0.1') {
    throw new Error(`[ISOLATION FAILED] Backend API URL is not loopback: ${E2E_API_URL}`);
  }

  const healthRes = await request.get(`${E2E_API_URL}/api/health`);
  if (!healthRes.ok()) {
    throw new Error(`[ISOLATION FAILED] Backend health check failed: ${healthRes.status()}`);
  }
  const healthJson = await healthRes.json();
  if (healthJson.status !== 'ok') {
    throw new Error('[ISOLATION FAILED] Backend health report is not ok');
  }

  console.log(`[ISOLATION] Dedicated DB Directory: ${dbDir}`);
  console.log(`[ISOLATION] Loopback API: ${E2E_API_URL} (Port ${E2E_API_PORT})`);
  console.log(`[ISOLATION] Loopback Web: http://localhost:${E2E_WEB_PORT} (Port ${E2E_WEB_PORT})`);

  // Ensure admin user PIN is ready
  const loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
    data: { userId: 1, pin: TEST_PIN },
  });

  let adminCookie = loginRes.headers()['set-cookie'];

  if (!loginRes.ok()) {
    const login1234 = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin: '1234' },
    });
    if (login1234.ok()) {
      const cookieLine = login1234.headers()['set-cookie'];
      const changeRes = await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
        headers: cookieLine ? { Cookie: cookieLine } : {},
        data: { currentPin: '1234', newPin: TEST_PIN },
      });
      if (!changeRes.ok()) {
        throw new Error(`Change PIN failed in beforeAll: ${changeRes.status()}`);
      }
      adminCookie = changeRes.headers()['set-cookie'] || cookieLine;
    } else {
      const loginOther = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
        data: { userId: 1, pin: '982143' },
      });
      if (loginOther.ok()) {
        const cookieLine = loginOther.headers()['set-cookie'];
        const changeRes = await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
          headers: cookieLine ? { Cookie: cookieLine } : {},
          data: { currentPin: '982143', newPin: TEST_PIN },
        });
        adminCookie = changeRes.headers()['set-cookie'] || cookieLine;
      } else {
        throw new Error('Admin login failed in beforeAll');
      }
    }
  }

  // Create isolated synthetic product with shopStock = 1
  const prodRes = await request.post(`${E2E_API_URL}/api/products`, {
    headers: adminCookie ? { Cookie: adminCookie } : {},
    data: {
      name: synthProductName,
      buyPrice: 50,
      sellPrice: 100,
      barcode: synthBarcode,
      shopStock: 1,
      status: 'good',
    },
  });
  if (!prodRes.ok()) {
    throw new Error(
      `Failed to create synthetic test product: ${prodRes.status()} ${await prodRes.text()}`
    );
  }

  const getRes = await request.get(`${E2E_API_URL}/api/products`, {
    headers: adminCookie ? { Cookie: adminCookie } : {},
  });
  if (!getRes.ok()) {
    throw new Error(`Failed to list products: ${getRes.status()}`);
  }
  const products = await getRes.json();
  const found = products.find((p: { barcode: string }) => p.barcode === synthBarcode);
  if (!found) {
    throw new Error(`Synthetic product ${synthBarcode} not found after creation`);
  }
  synthProductId = found.id;
});

test('isolated real UI checkout triggers 409 INSUFFICIENT_STOCK and deadletters outbox item', async ({
  page,
  request,
}) => {
  // Authenticate API request context for test-level server queries
  const loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
    data: { userId: 1, pin: TEST_PIN },
  });
  const cookieLine = loginRes.headers()['set-cookie'];
  const authHeaders = cookieLine ? { Cookie: cookieLine } : {};

  // Navigate to application in fresh incognito context
  await page.goto('/');

  // Verify origin matches the isolated loopback port
  const pageOrigin = await page.evaluate(() => window.location.origin);
  expect(
    pageOrigin === `http://localhost:${E2E_WEB_PORT}`,
    'Frontend origin must match isolated port'
  ).toBe(true);

  // Verify frontend proxy routes /api to the isolated backend
  const proxyHealth = await page.evaluate(async () => {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      return { ok: res.ok, status: data?.status };
    } catch {
      return { ok: false, status: 'error' };
    }
  });
  expect(
    proxyHealth.ok && proxyHealth.status === 'ok',
    'Frontend proxy must route /api to isolated backend'
  ).toBe(true);

  // Verify IndexedDB outbox in fresh context is completely empty before starting
  const initialOutboxCount = await page.evaluate(async () => {
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('YounesPOS_DB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('outbox')) return resolve(0);
        const tx = db.transaction('outbox', 'readonly');
        const store = tx.objectStore('outbox');
        const countReq = store.count();
        countReq.onsuccess = () => resolve(countReq.result);
        countReq.onerror = () => reject(countReq.error);
      };
    });
  });
  expect(initialOutboxCount === 0, 'Initial outbox count must be 0').toBe(true);

  // 2. Login via UI using test PIN pad
  await expect(page.getByRole('heading', { name: /أهلاً/ })).toBeVisible({ timeout: 15000 });
  for (const digit of TEST_PIN) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page.getByTestId('pos-screen')).toBeVisible({ timeout: 15000 });

  // 3. Add synthetic product to the cart
  await expect(page.locator('[data-testid="product-tile"]').first()).toBeVisible({
    timeout: 15000,
  });
  await page.locator('input[type="text"]').first().fill(synthProductName);
  const synthTile = page
    .locator('[data-testid="product-tile"]', { hasText: synthProductName })
    .first();
  await expect(synthTile).toBeVisible({ timeout: 10000 });
  await synthTile.click();

  // Verify cart contains the line item
  await expect(page.getByTestId('cart-line').first()).toBeVisible();

  // 4. Create stock conflict AFTER product is in cart:
  // Concurrently deplete the single stock unit on the server via API (positive control)
  const depleteRes = await request.post(`${E2E_API_URL}/api/checkout`, {
    headers: authHeaders,
    data: {
      cart: [{ id: synthProductId, qty: 1, price: 100 }],
      paymentMethod: 'cash',
      amountPaid: 100,
      idempotencyKey: depleteIdempotencyKey,
    },
  });
  expect(depleteRes.ok(), 'Concurrent stock-depletion sale must succeed').toBe(true);

  // Verify server stock is now 0
  const verifyStockRes = await request.get(`${E2E_API_URL}/api/products`, {
    headers: authHeaders,
  });
  const prodsAfterDeplete = await verifyStockRes.json();
  const prodDepleted = prodsAfterDeplete.find((p: { id: number }) => p.id === synthProductId);
  expect(prodDepleted.shopStock === 0, 'Server stock must be 0 after depletion').toBe(true);

  // 5. Intercept request before response to verify BOTH:
  // (a) Online-first checkout rejects 409 INSUFFICIENT_STOCK synchronously without polluting Outbox or clearing cart
  // (b) When a transient network drop forces fallback to Outbox, Outbox flush receives real server 409 and deadletters it
  const requestCaptures = new Map<Request, CapturedRequestData>();
  let simulateDirectCheckoutOfflineDrop = false;

  await page.route('**/api/checkout', async route => {
    const req = route.request();
    if (req.method() === 'POST') {
      const headers = req.headers();
      const rawPostData = req.postDataJSON() as { idempotencyKey?: string } | null;
      const idempotencyKey = headers['idempotency-key'] || rawPostData?.idempotencyKey;

      let preSnapshot: OutboxItemSnapshot | null = null;
      if (typeof idempotencyKey === 'string' && idempotencyKey.trim().length > 0) {
        preSnapshot = await page.evaluate(async (targetKey: string) => {
          return new Promise<OutboxItemSnapshot | null>(resolve => {
            const req = indexedDB.open('YounesPOS_DB');
            req.onerror = () => resolve(null);
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('outbox')) return resolve(null);
              const tx = db.transaction('outbox', 'readonly');
              const store = tx.objectStore('outbox');
              const getAllReq = store.getAll();
              getAllReq.onsuccess = () => {
                const items = getAllReq.result as OutboxItemSnapshot[] | undefined;
                const item =
                  items &&
                  items.find(
                    (i: OutboxItemSnapshot) =>
                      i.idempotencyKey === targetKey &&
                      typeof i.endpoint === 'string' &&
                      i.endpoint.includes('/api/checkout')
                  );
                resolve(item ? (JSON.parse(JSON.stringify(item)) as OutboxItemSnapshot) : null);
              };
              getAllReq.onerror = () => resolve(null);
            };
          });
        }, idempotencyKey);
      }

      // During phase (b), abort direct PosAPI.checkout attempts (not yet in outbox) to force Outbox fallback,
      // then allow the real Outbox flush request (preSnapshot !== null) to reach the real server!
      if (simulateDirectCheckoutOfflineDrop && preSnapshot === null) {
        await route.abort('failed');
        return;
      }

      requestCaptures.set(req, {
        url: req.url(),
        method: req.method(),
        idempotencyKey,
        preResponseOutboxSnapshot: preSnapshot,
      });
    }

    // Continue the real request to the real server without mocking!
    await route.continue();
  });

  // Phase (a): Online-first synchronous rejection keeps cart intact and Outbox empty
  const directCheckoutPromise = page.waitForResponse(
    res => res.url().includes('/api/checkout') && res.request().method() === 'POST'
  );
  await page.getByTestId('checkout-btn').click();
  const directResponse = await directCheckoutPromise;
  expect(
    directResponse.status() === 409,
    'Online direct checkout must receive 409 immediately'
  ).toBe(true);
  const directJson = await directResponse.json();
  expect(
    directJson.code === 'INSUFFICIENT_STOCK',
    'Direct checkout error code must be INSUFFICIENT_STOCK'
  ).toBe(true);
  await expect(page.getByTestId('cart-line').first()).toBeVisible();

  const outboxAfterDirectReject = await page.evaluate(async () => {
    return new Promise<number>((resolve, reject) => {
      const req = indexedDB.open('YounesPOS_DB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('outbox')) return resolve(0);
        const tx = db.transaction('outbox', 'readonly');
        const countReq = tx.objectStore('outbox').count();
        countReq.onsuccess = () => resolve(countReq.result);
        countReq.onerror = () => reject(countReq.error);
      };
    });
  });
  expect(
    outboxAfterDirectReject === 0,
    'Online direct 409 rejection must NOT enqueue into Outbox'
  ).toBe(true);

  // Phase (b): Transient network drop during checkout queues into Outbox; real flush gets 409 -> deadletter
  simulateDirectCheckoutOfflineDrop = true;
  const checkoutPromise = page.waitForResponse(
    res => res.url().includes('/api/checkout') && res.request().method() === 'POST'
  );

  // Submit real UI checkout while stock is 0 and direct request drops (falls back to Outbox)
  await page.getByTestId('checkout-btn').click();

  // Verify HTTP 409 and error code from Outbox flush against real server
  const checkoutResponse = await checkoutPromise;
  expect(checkoutResponse.status() === 409, 'Server response status must be 409').toBe(true);

  // Retrieve capture specifically tied to the exact checkout response request
  const matchedRequest = checkoutResponse.request();
  const capturedData = requestCaptures.get(matchedRequest);
  if (!capturedData) {
    throw new Error(
      `[LINKAGE FAILED] No pre-response capture found for checkout response request: ${matchedRequest.url()}`
    );
  }

  const capturedRequestInfo: { url: string; method: string; idempotencyKey?: string } = {
    url: capturedData.url,
    method: capturedData.method,
    idempotencyKey: capturedData.idempotencyKey,
  };
  const preResponseOutboxSnapshot = capturedData.preResponseOutboxSnapshot;

  const responseJson = await checkoutResponse.json();
  expect(responseJson.code === 'INSUFFICIENT_STOCK', 'Error code must be INSUFFICIENT_STOCK').toBe(
    true
  );
  expect(responseJson.available === 0, 'Available stock must be 0').toBe(true);
  expect(responseJson.requested === 1, 'Requested quantity must be 1').toBe(true);

  // 6. Verify Outbox item asynchronously transitions to deadletter via polling
  await page.waitForFunction(
    async () => {
      return new Promise<boolean>(resolve => {
        const req = indexedDB.open('YounesPOS_DB');
        req.onerror = () => resolve(false);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('outbox')) return resolve(false);
          const tx = db.transaction('outbox', 'readonly');
          const store = tx.objectStore('outbox');
          const getAllReq = store.getAll();
          getAllReq.onsuccess = () => {
            const items = getAllReq.result as Array<{ status?: string }> | undefined;
            resolve(
              Boolean(items && items.some((i: { status?: string }) => i.status === 'deadletter'))
            );
          };
          getAllReq.onerror = () => resolve(false);
        };
      });
    },
    { timeout: 15000 }
  );

  // Read outbox contents from IndexedDB
  const outboxItems = await page.evaluate(async () => {
    return new Promise<OutboxItemSnapshot[]>((resolve, reject) => {
      const req = indexedDB.open('YounesPOS_DB');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('outbox')) return resolve([]);
        const tx = db.transaction('outbox', 'readonly');
        const store = tx.objectStore('outbox');
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => resolve(getAllReq.result as OutboxItemSnapshot[]);
        getAllReq.onerror = () => reject(getAllReq.error);
      };
    });
  });

  expect(outboxItems.length === 1, 'Outbox must retain exactly 1 item').toBe(true);
  const deadletterRow = outboxItems[0];
  if (!deadletterRow) {
    throw new Error('Retained outbox item missing');
  }

  // Assert deadletter status and preserved error code
  expect(deadletterRow.status === 'deadletter', 'Status must be deadletter').toBe(true);
  expect(
    typeof deadletterRow.endpoint === 'string' && deadletterRow.endpoint.includes('/api/checkout'),
    'Endpoint must contain /api/checkout'
  ).toBe(true);
  expect(
    typeof deadletterRow.lastError === 'string' &&
      deadletterRow.lastError.includes('INSUFFICIENT_STOCK'),
    'lastError must contain INSUFFICIENT_STOCK'
  ).toBe(true);
  expect(deadletterRow.retries >= 1, 'Retries must be >= 1').toBe(true);

  // Assert linkage between captured 409 request and the enqueued outbox item
  expect(capturedRequestInfo !== null, 'Request info must have been captured').toBe(true);
  expect(
    preResponseOutboxSnapshot !== null,
    'Pre-response outbox snapshot must have been captured'
  ).toBe(true);
  const isCapturedIdempNonEmpty =
    typeof capturedRequestInfo?.idempotencyKey === 'string' &&
    capturedRequestInfo.idempotencyKey.trim().length > 0;
  expect(
    isCapturedIdempNonEmpty,
    'Captured request idempotencyKey must be a non-empty string'
  ).toBe(true);
  expect(
    capturedRequestInfo?.idempotencyKey === preResponseOutboxSnapshot?.idempotencyKey,
    'Captured 409 request must link to pre-response outbox item idempotencyKey'
  ).toBe(true);

  // Assert existence of payload and non-empty idempotency key before comparison (without value printing)
  const hasPrePayload =
    preResponseOutboxSnapshot?.payload !== undefined && preResponseOutboxSnapshot?.payload !== null;
  expect(hasPrePayload, 'Pre-response outbox payload must exist').toBe(true);

  const isPreIdempNonEmpty =
    typeof preResponseOutboxSnapshot?.idempotencyKey === 'string' &&
    preResponseOutboxSnapshot.idempotencyKey.trim().length > 0;
  expect(isPreIdempNonEmpty, 'Pre-response outbox idempotencyKey must be a non-empty string').toBe(
    true
  );

  const hasRetainedPayload = deadletterRow.payload !== undefined && deadletterRow.payload !== null;
  expect(hasRetainedPayload, 'Retained outbox payload must exist').toBe(true);

  const isRetainedIdempNonEmpty =
    typeof deadletterRow.idempotencyKey === 'string' &&
    deadletterRow.idempotencyKey.trim().length > 0;
  expect(isRetainedIdempNonEmpty, 'Retained outbox idempotencyKey must be a non-empty string').toBe(
    true
  );

  // Assert comparison between pre-response captured outbox item and retained post-response outbox item
  expect(
    deadletterRow.idempotencyKey === preResponseOutboxSnapshot?.idempotencyKey,
    'Retained idempotencyKey must match pre-response snapshot exactly'
  ).toBe(true);
  expect(
    JSON.stringify(deadletterRow.payload) === JSON.stringify(preResponseOutboxSnapshot?.payload),
    'Retained full payload must match pre-response snapshot exactly'
  ).toBe(true);

  // 7. Read-only Server Verification & Positive Control
  const docsRes = await request.get(`${E2E_API_URL}/api/documents`, {
    headers: authHeaders,
  });
  const documents = await docsRes.json();

  // Positive control: documents response must include the successful stock-depletion sale and its idempotency key
  const hasDepleteDoc = (documents as Array<{ idempotencyKey?: string }>).some(
    (d: { idempotencyKey?: string }) => d.idempotencyKey === depleteIdempotencyKey
  );
  expect(
    hasDepleteDoc,
    'Positive control: documents must contain the successful depletion sale'
  ).toBe(true);

  // Negative invariant: verify no document exists for the rejected operation
  const hasRejectedDoc = (documents as Array<{ idempotencyKey?: string }>).some(
    (d: { idempotencyKey?: string }) => d.idempotencyKey === deadletterRow.idempotencyKey
  );
  expect(
    hasRejectedDoc,
    'Invariant: documents must NOT contain any record for the rejected operation'
  ).toBe(false);

  // Recheck stock after rejection: still 0 (was not decremented below 0)
  const finalStockRes = await request.get(`${E2E_API_URL}/api/products`, {
    headers: authHeaders,
  });
  const finalProducts = await finalStockRes.json();
  const finalProd = finalProducts.find((p: { id: number }) => p.id === synthProductId);
  expect(
    finalProd.shopStock === 0,
    'Invariant: product stock must remain 0 after rejected operation'
  ).toBe(true);

  console.log('[EVIDENCE] Test completed successfully: 409 INSUFFICIENT_STOCK verified.');
  console.log(
    '[EVIDENCE] Outbox status verified as deadletter with retained payload and idempotency key.'
  );
  console.log('[EVIDENCE] Positive control and server invariants verified.');
});
