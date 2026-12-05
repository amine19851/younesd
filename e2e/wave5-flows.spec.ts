import { test, expect } from './fixtures';
import { E2E_API_URL } from './env';

let authCookie = '';
let e2eProductId: number | string = '';

async function uiLogin(page: import('@playwright/test').Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /أهلاً/ })).toBeVisible({ timeout: 15000 });

  const pin = process.env.E2E_PASS || '482715';
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await expect(page.getByTestId('pos-screen')).toBeVisible({ timeout: 15000 });
}

test.describe('Wave 5 Production Readiness E2E Flows', () => {
  test.beforeAll(async ({ request }) => {
    const pin = process.env.E2E_PASS || '482715';
    let loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin },
    });

    if (!loginRes.ok()) {
      const login1234 = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
        data: { userId: 1, pin: '1234' },
      });
      if (login1234.ok()) {
        const c = login1234.headers()['set-cookie'] || '';
        await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
          headers: { Cookie: c },
          data: { currentPin: '1234', newPin: pin },
        });
        loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
          data: { userId: 1, pin },
        });
      } else {
        const loginOther = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
          data: { userId: 1, pin: '982143' },
        });
        if (loginOther.ok()) {
          const c = loginOther.headers()['set-cookie'] || '';
          await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
            headers: { Cookie: c },
            data: { currentPin: '982143', newPin: pin },
          });
          loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
            data: { userId: 1, pin },
          });
        }
      }
    }

    expect(loginRes.ok()).toBe(true);
    authCookie = loginRes.headers()['set-cookie'] || '';
    expect(authCookie).toContain('session_token=');

    // Ensure dedicated product exists for Wave 5 E2E tests
    const barcode = 'E2E-W5-888';
    const prodListRes = await request.get(`${E2E_API_URL}/api/products`, {
      headers: { Cookie: authCookie },
    });
    const list = await prodListRes.json();
    const existing = Array.isArray(list)
      ? list.find((p: { barcode: string }) => p.barcode === barcode)
      : null;

    if (existing) {
      e2eProductId = existing.id;
    } else {
      const createRes = await request.post(`${E2E_API_URL}/api/products`, {
        headers: { Cookie: authCookie },
        data: {
          name: 'Wave 5 Return Test Item',
          buyPrice: 200,
          sellPrice: 300,
          barcode,
          shopStock: 50,
          status: 'good',
        },
      });
      expect(createRes.ok()).toBe(true);
      const created = await createRes.json();
      e2eProductId = created.product?.id ?? created.id;
    }
  });

  test('CommandPalette navigates via Ctrl+K, Treasury renders .print-area, and Bell notifications open', async ({
    page,
  }) => {
    await uiLogin(page);

    // 1. Open Command Palette with Ctrl+K
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-palette-overlay')).toBeVisible();

    const searchInput = page.getByTestId('command-palette-input');
    await searchInput.fill('الخزينة');
    const treasuryOption = page.getByText('الخزينة والسيولة النقدية (Treasury)');
    await expect(treasuryOption).toBeVisible();
    await treasuryOption.click();

    // Verify we landed in Treasury and it carries .print-area (fixes blank print bug)
    await expect(page.getByRole('heading', { name: /الخزينة والسيولة النقدية/i })).toBeVisible({
      timeout: 15000,
    });
    const hasPrintArea = await page.locator('.print-area').count();
    expect(hasPrintArea).toBeGreaterThan(0);

    // 2. Open Notifications Bell popover
    const bellBtn = page.getByRole('button', { name: 'التنبيهات' });
    await expect(bellBtn).toBeVisible();
    await bellBtn.click();
    await expect(page.getByText('التنبيهات والإشعارات')).toBeVisible();
  });

  test('Mobile pairing, authenticated catalog pull, inventory count push, and desktop audit tab render', async ({
    page,
    request,
  }) => {
    const deviceId = 'e2e-mobile-scanner-1';

    // 1. Register mobile device (admin)
    const regRes = await request.post(`${E2E_API_URL}/api/mobile/register`, {
      headers: { Cookie: authCookie },
      data: { device_id: deviceId, device_name: 'E2E Mobile Scanner' },
    });
    expect(regRes.ok()).toBe(true);
    const regData = await regRes.json();
    expect(regData.success).toBe(true);
    expect(regData.token).toBeTruthy();

    // 2. Verify invalid token is rejected on /api/mobile/pull
    const unauthPull = await request.get(`${E2E_API_URL}/api/mobile/pull?limit=10`, {
      headers: { 'x-device-id': deviceId, 'x-device-token': 'wrong-token' },
    });
    expect(unauthPull.status()).toBe(401);

    // 3. Verify valid device token pulls catalog containing E2E-W5-888
    const pullRes = await request.get(`${E2E_API_URL}/api/mobile/pull?limit=500`, {
      headers: {
        Authorization: `Bearer ${regData.token}`,
        'x-device-id': deviceId,
        'x-device-token': regData.token,
      },
    });
    expect(pullRes.ok()).toBe(true);
    const pullBody = await pullRes.json();
    expect(pullBody.success).toBe(true);
    const catalogProducts = pullBody.data?.products ?? [];
    expect(catalogProducts.some((p: { barcode: string }) => p.barcode === 'E2E-W5-888')).toBe(true);

    // 4. Push blind count from mobile
    const pushRes = await request.post(`${E2E_API_URL}/api/mobile/push`, {
      headers: {
        Authorization: `Bearer ${regData.token}`,
        'x-device-token': regData.token,
      },
      data: {
        device_id: deviceId,
        events: [
          {
            event_id: `ev-e2e-${Date.now()}`,
            entity_type: 'inventory_count',
            entity_id: 'E2E-W5-888',
            action: 'INSERT',
            payload: { counted: 48 },
            created_at: Math.floor(Date.now() / 1000),
          },
        ],
      },
    });
    expect(pushRes.ok()).toBe(true);

    // 5. Verify pending count appears in Desktop UI Mobile Audit tab
    await uiLogin(page);
    await page.evaluate(() => {
      window.location.hash = '#/inventory';
    });
    const mobileAuditTab = page.getByRole('button', { name: /جرد الهاتف/i });
    await expect(mobileAuditTab).toBeVisible({ timeout: 15000 });
    await mobileAuditTab.click();
    await expect(page.getByText(/قراءات جرد الهاتف المعلقة/i)).toBeVisible({ timeout: 10000 });
  });

  test('Shift management, checkout sale, and stock-restoring return flow', async ({ request }) => {
    // 1. Ensure an open shift exists
    const currentShiftRes = await request.get(`${E2E_API_URL}/api/shifts/current`, {
      headers: { Cookie: authCookie },
    });
    expect(
      currentShiftRes.ok(),
      `GET /api/shifts/current failed: status=${currentShiftRes.status()} body=${await currentShiftRes.text()}`
    ).toBe(true);
    const currentShiftBody = await currentShiftRes.json();
    if (!currentShiftBody.shift) {
      const openRes = await request.post(`${E2E_API_URL}/api/shifts/open`, {
        headers: { Cookie: authCookie },
        data: { openingFloatCents: 100000 },
      });
      expect(openRes.status()).toBe(201);
    }

    // Read stock before sale
    const prodBeforeRes = await request.get(`${E2E_API_URL}/api/products`, {
      headers: { Cookie: authCookie },
    });
    const prodBeforeList = await prodBeforeRes.json();
    const beforeProd = prodBeforeList.find(
      (p: { id: number | string }) => String(p.id) === String(e2eProductId)
    );
    const stockBefore = Number(beforeProd.shopStock);

    // 2. Create checkout sale for 3 units
    const checkoutKey = `e2e-w5-sale-${Date.now()}`;
    const saleRes = await request.post(`${E2E_API_URL}/api/checkout`, {
      headers: { Cookie: authCookie },
      data: {
        idempotencyKey: checkoutKey,
        cart: [
          {
            id: e2eProductId,
            qty: 3,
            price: 300,
          },
        ],
        paymentMethod: 'cash',
        amountPaid: 900,
      },
    });
    expect(
      saleRes.ok(),
      `POST /api/checkout failed: status=${saleRes.status()} body=${await saleRes.text()}`
    ).toBe(true);
    const saleBody = await saleRes.json();
    const docId = saleBody.document?.id ?? saleBody.documentId ?? saleBody.id;
    expect(docId).toBeTruthy();

    // 3. Process return of 2 units within 24h window
    const returnKey = `e2e-w5-ret-${Date.now()}`;
    const returnRes = await request.post(`${E2E_API_URL}/api/returns`, {
      headers: { Cookie: authCookie },
      data: {
        idempotencyKey: returnKey,
        originalDocId: docId,
        refundMethod: 'cash',
        reason: 'E2E Wave 5 Return Test',
        items: [
          {
            productId: e2eProductId,
            returnQty: 2,
          },
        ],
      },
    });
    expect(
      returnRes.ok(),
      `POST /api/returns failed: status=${returnRes.status()} body=${await returnRes.text()}`
    ).toBe(true);

    // 4. Verify net stock changed by exactly -1 (-3 sold + 2 returned)
    const prodAfterRes = await request.get(`${E2E_API_URL}/api/products`, {
      headers: { Cookie: authCookie },
    });
    const prodAfterList = await prodAfterRes.json();
    const afterProd = prodAfterList.find(
      (p: { id: number | string }) => String(p.id) === String(e2eProductId)
    );
    expect(Number(afterProd.shopStock)).toBe(stockBefore - 1);
  });
});
