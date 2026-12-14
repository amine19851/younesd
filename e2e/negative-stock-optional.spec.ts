import { test, expect } from './fixtures';
import { E2E_API_URL } from './env';

let authCookie = '';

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

async function resetNegativeStockPolicy(request: import('@playwright/test').APIRequestContext) {
  if (!authCookie) return;
  await request.post(`${E2E_API_URL}/api/settings`, {
    headers: { Cookie: authCookie },
    data: {
      negativeStockMode: 'off',
      negativeStockMaxCap: 0,
      negativeStockBlockFefo: true,
      requirePinForNegativeStock: false,
    },
  });
}

test.describe('Wave N3 Optional Negative Stock E2E', () => {
  test.beforeAll(async ({ request }) => {
    const pin = process.env.E2E_PASS || '482715';
    let loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin },
    });

    if (!loginRes.ok()) {
      for (const fallbackPin of ['1234', '982143']) {
        const fbRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
          data: { userId: 1, pin: fallbackPin },
        });
        if (fbRes.ok()) {
          const c = fbRes.headers()['set-cookie'] || '';
          await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
            headers: { Cookie: c },
            data: { currentPin: fallbackPin, newPin: pin },
          });
          loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
            data: { userId: 1, pin },
          });
          break;
        }
      }
    }

    expect(loginRes.ok()).toBe(true);
    authCookie = loginRes.headers()['set-cookie'] || '';
    expect(authCookie).toContain('session_token=');

    await resetNegativeStockPolicy(request);
  });

  test.afterAll(async ({ request }) => {
    await resetNegativeStockPolicy(request);
  });

  test('supports per_product negative stock checkout, negative inventory display, and purchase cover draft', async ({
    page,
    request,
  }) => {
    const barcode = `E2E-NEG-${Date.now()}`;
    const itemName = `Neg Stock ${Date.now()}`;

    try {
      // 1. Activate per_product negative stock policy
      const savePolicyRes = await request.post(`${E2E_API_URL}/api/settings`, {
        headers: { Cookie: authCookie },
        data: {
          negativeStockMode: 'per_product',
          negativeStockMaxCap: 5,
          negativeStockBlockFefo: true,
          requirePinForNegativeStock: false,
        },
      });
      expect(savePolicyRes.ok()).toBe(true);

      // 2. Create a 0-stock product opted-in to allowNegativeStock
      const createRes = await request.post(`${E2E_API_URL}/api/products`, {
        headers: { Cookie: authCookie },
        data: {
          name: itemName,
          barcode,
          category: 'مواد أساسية',
          buyPrice: 100,
          sellPrice: 150,
          shopStock: 0,
          warehouseStock: 0,
          minStock: 2,
          allowNegativeStock: true,
          status: 'out',
        },
      });
      expect(createRes.ok()).toBe(true);
      const createdJson = await createRes.json();
      const prodId = createdJson.product?.id ?? createdJson.id;
      expect(prodId).toBeTruthy();

      // 3. Log into UI and sell 1 unit on POS
      await uiLogin(page);
      const searchBox = page.getByPlaceholder('ابحث بالاسم أو امسح الباركود...');
      await searchBox.fill(barcode);
      const tile = page.getByTestId('product-tile').filter({ hasText: itemName }).first();
      await expect(tile).toBeVisible({ timeout: 10000 });
      await tile.click();

      await expect(page.getByTestId('cart-oversold-banner')).toBeVisible({ timeout: 5000 });

      const checkoutWait = page.waitForResponse(
        res => res.url().includes('/api/checkout') && res.request().method() === 'POST'
      );
      await page.getByTestId('checkout-btn').click();
      const checkoutRes = await checkoutWait;
      expect(checkoutRes.status()).toBe(200);

      // 4. Verify POS tile displays real negative stock -1 after sale
      await searchBox.fill(barcode);
      await expect(tile).toContainText('-1', { timeout: 10000 });

      // 5. Navigate to Inventory, filter by negative stock, and open purchase cover draft
      await page.evaluate(() => {
        window.location.hash = '#/inventory';
      });
      const negCard = page.getByTitle(
        'تصفية وعرض الأصناف ذات المخزون السالب لتغطيتها بفاتورة شراء'
      );
      await expect(negCard).toBeVisible({ timeout: 10000 });
      await negCard.click();

      await expect(page.getByText(/مخزون سالب \(بانتظار الفاتورة\)/)).toBeVisible({
        timeout: 10000,
      });
      await expect(page.getByText(/-1 \(سالب\)/).first()).toBeVisible({ timeout: 10000 });
      const coverAllBtn = page.getByRole('button', {
        name: 'تغطية جميع الأصناف السالبة بفاتورة شراء',
      });
      await coverAllBtn.scrollIntoViewIfNeeded();
      await coverAllBtn.click();

      await expect(page.getByText('إنشاء أمر شراء جديد')).toBeVisible({ timeout: 10000 });
    } finally {
      // Mandatory cleanup: restore default 'off' mode so e2e/outbox-409.spec.ts stays 100% isolated
      await resetNegativeStockPolicy(request);
    }
  });
});
