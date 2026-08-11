import { test, expect } from './fixtures';

async function login(page) {
  await page.goto('/');
  await page.getByTestId('username').fill(process.env.E2E_USER || 'admin');
  await page.getByTestId('password').fill(process.env.E2E_PASS || 'admin123');
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('pos-screen')).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  const loginRes = await request.post('http://localhost:3000/api/auth/login', {
    data: {
      username: process.env.E2E_USER || 'admin',
      password: process.env.E2E_PASS || 'admin123',
    },
  });
  if (loginRes.ok()) {
    const { token } = await loginRes.json();
    await request.post('http://localhost:3000/api/products', {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        name: 'E2E Test Product',
        buyPrice: 100,
        sellPrice: 150,
        barcode: 'E2E-999',
        shopStock: 1000,
        status: 'good',
      },
    });
  } else {
    console.error('Setup: Login failed:', loginRes.status());
  }
});

test('online sale completes', async ({ page }) => {
  await login(page);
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
  await context.setOffline(true);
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
