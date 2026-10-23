import { test, expect } from './fixtures';
import { E2E_API_URL } from './env';

async function login(page) {
  await page.goto('/');

  // Wait for PinLogin screen
  await expect(page.getByText('اختر المستخدم')).toBeVisible();

  // Click on the Admin user profile (ID 1)
  await page.getByText('Admin').click();

  // Enter the PIN (e.g., 4827 since beforeAll sets it to 4827)
  const pin = process.env.E2E_PASS || '4827';
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }

  // Explicit confirmation button (Q-75 / Owner login upgrade)
  await page.getByRole('button', { name: 'دخول', exact: true }).click();

  // Check if we hit the pos screen
  await expect(page.getByTestId('pos-screen')).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  let loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
    data: { userId: 1, pin: '1234' },
  });

  if (loginRes.ok()) {
    const changeRes = await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
      data: { currentPin: '1234', newPin: process.env.E2E_PASS || '4827' },
    });
    if (!changeRes.ok())
      throw new Error(`Change PIN failed: ${changeRes.status()} ${await changeRes.text()}`);
  } else {
    loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin: process.env.E2E_PASS || '4827' },
    });
    if (!loginRes.ok())
      throw new Error(`Login failed: ${loginRes.status()} ${await loginRes.text()}`);
  }

  const prodRes = await request.post(`${E2E_API_URL}/api/products`, {
    data: {
      name: 'E2E Test Product',
      buyPrice: 100,
      sellPrice: 150,
      barcode: 'E2E-999',
      shopStock: 1000,
      status: 'good',
    },
  });
  if (!prodRes.ok())
    throw new Error(`Product create failed: ${prodRes.status()} ${await prodRes.text()}`);

  const getRes = await request.get(`${E2E_API_URL}/api/products`);
  if (!getRes.ok())
    throw new Error(`Product get failed: ${getRes.status()} ${await getRes.text()}`);
  const prods = await getRes.json();
  if (!prods.find((p: { barcode: string }) => p.barcode === 'E2E-999'))
    throw new Error('E2E-999 not found');
});

test('online sale completes', async ({ page }) => {
  await login(page);
  // Wait for products to load before searching
  await expect(page.locator('[data-testid="product-tile"]').first()).toBeVisible({
    timeout: 15000,
  });
  await page.locator('input[type="text"]').first().fill('E2E Test Product');
  await page
    .locator('[data-testid="product-tile"]', { hasText: 'E2E Test Product' })
    .first()
    .click();
  await expect(page.getByTestId('cart-line').first()).toBeVisible();
  await page.getByTestId('checkout-btn').click();
  await expect(page.getByTestId('sale-success')).toBeVisible();
});

test('offline sale queues then syncs', async ({ page, context }) => {
  await login(page);
  // Wait for products to load before searching
  await expect(page.locator('[data-testid="product-tile"]').first()).toBeVisible({
    timeout: 15000,
  });
  await context.setOffline(true);
  await page.locator('input[type="text"]').first().fill('E2E Test Product');
  await page
    .locator('[data-testid="product-tile"]', { hasText: 'E2E Test Product' })
    .first()
    .click();
  await page.getByTestId('checkout-btn').click();
  await expect(page.getByTestId('sale-success')).toBeVisible();
  await expect(page.getByTestId('sync-indicator')).toContainText(/1|pending|معلّق/i);
  await context.setOffline(false);
  await expect(page.getByTestId('sync-indicator')).toContainText(/0|synced|متزامن/i, {
    timeout: 15_000,
  });
});

test('crash net shows recovery screen', async ({ page }) => {
  await login(page);
  await page.evaluate(() => {
    window.location.hash = '#/__crashtest';
  });
  await expect(page.getByRole('heading', { name: /حدث خطأ/i })).toBeVisible();
});
