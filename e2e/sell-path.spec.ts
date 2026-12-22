import { test, expect } from './fixtures';
import { E2E_API_URL } from './env';

async function login(page) {
  await page.goto('/');

  // Wait for owner auto-selection and PIN pad to be ready
  await expect(page.getByRole('heading', { name: /أهلاً/ })).toBeVisible({ timeout: 15000 });

  // Enter the PIN (e.g., 482715 conforming to 6-12 digit policy)
  const pin = process.env.E2E_PASS || '482715';
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }

  // Explicit confirmation button (Q-75 / Owner login upgrade)
  await page.getByRole('button', { name: 'دخول', exact: true }).click();

  // Check if we hit the pos screen
  await expect(page.getByTestId('pos-screen')).toBeVisible({ timeout: 15000 });
}

test.beforeAll(async ({ request }) => {
  const pin = process.env.E2E_PASS || '482715';

  const loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
    data: { userId: 1, pin },
  });

  if (!loginRes.ok()) {
    // If user has default PIN 1234, upgrade to 6-digit pin
    const login1234 = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin: '1234' },
    });
    if (login1234.ok()) {
      const cookieLine = login1234.headers()['set-cookie'];
      const changeRes = await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
        headers: cookieLine ? { Cookie: cookieLine } : {},
        data: { currentPin: '1234', newPin: pin },
      });
      if (!changeRes.ok())
        throw new Error(`Change PIN failed: ${changeRes.status()} ${await changeRes.text()}`);
    } else {
      // In case previous test set another known pin like 982143
      const loginOther = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
        data: { userId: 1, pin: '982143' },
      });
      if (loginOther.ok()) {
        const cookieLine = loginOther.headers()['set-cookie'];
        await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
          headers: cookieLine ? { Cookie: cookieLine } : {},
          data: { currentPin: '982143', newPin: pin },
        });
      } else {
        throw new Error(`Login failed for admin user in beforeAll`);
      }
    }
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

test('keyboard-only sale completes via / search, Cart-First Focus, and two-step Enter checkout', async ({
  page,
}) => {
  await login(page);
  await expect(page.locator('[data-testid="product-tile"]').first()).toBeVisible({
    timeout: 15000,
  });

  // 1. Cart-First Focus on mount: #cart-panel holds focus, '/' jumps to #pos-product-search
  await expect(page.locator('#cart-panel')).toBeFocused();
  await page.keyboard.press('/');
  const searchInput = page.locator('#pos-product-search');
  await expect(searchInput).toBeFocused();
  await searchInput.fill('E2E-999');
  await page.keyboard.press('Enter');

  // 2. Item added and focus returned automatically to #cart-panel
  await expect(page.getByTestId('cart-line').first()).toBeVisible();
  await expect(page.locator('#cart-panel')).toBeFocused();

  // 2.5 CR+LF trailing-Enter cooldown (< 450ms) blocks accidental checkout immediately after barcode resolution
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('checkout-cash-input')).not.toBeVisible();
  await page.waitForTimeout(500);

  // 3. First Enter after cooldown opens CheckoutModal pre-filled with exact 150 DZD; second Enter confirms & closes
  await page.keyboard.press('Enter');
  const cashInput = page.getByTestId('checkout-cash-input');
  await expect(cashInput).toBeVisible();
  await expect(cashInput).toHaveValue('150');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('sale-success')).toBeVisible();
});
