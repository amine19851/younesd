import { test, expect } from './fixtures';

async function login(page) {
  await page.goto('/');

  // Wait for PinLogin screen
  await expect(page.getByText('اختر المستخدم')).toBeVisible();

  // Click on the Admin user profile (ID 1)
  await page.getByText('Admin').click();

  // Enter the PIN (e.g., 0000 since beforeAll sets it to 0000)
  const pin = process.env.E2E_PASS || '0000';
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }

  // Check if we hit the pos screen
  await expect(page.getByTestId('pos-screen')).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  // Login with default migration PIN '1234'
  const loginRes = await request.post('http://localhost:3000/api/auth/login-pin', {
    data: {
      userId: 1,
      pin: '1234',
    },
  });
  if (loginRes.ok()) {
    // The session cookie is automatically handled by Playwright request context
    await request.post('http://localhost:3000/api/products', {
      data: {
        name: 'E2E Test Product',
        buyPrice: 100,
        sellPrice: 150,
        barcode: 'E2E-999',
        shopStock: 1000,
        status: 'good',
      },
    });

    // Also, reset must_change_credentials to 0 so we can access POS screen
    await request.post('http://localhost:3000/api/auth/change-pin', {
      data: {
        currentPin: '1234',
        newPin: process.env.E2E_PASS || '0000',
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
