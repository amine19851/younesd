import { test, expect } from './fixtures';

async function login(page) {
  await page.goto('/');
  await page.getByTestId('username').fill(process.env.E2E_USER || 'tester');
  await page.getByTestId('password').fill(process.env.E2E_PASS || 'test1234');
  await page.getByTestId('login-btn').click();
  await expect(page.getByTestId('pos-screen')).toBeVisible();
}

test('online sale completes', async ({ page }) => {
  await login(page);
  await page.getByTestId('product-tile').first().click();
  await expect(page.getByTestId('cart-line').first()).toBeVisible();
  await page.getByTestId('checkout-btn').click();
  await expect(page.getByTestId('sale-success')).toBeVisible();
});

test('offline sale queues then syncs', async ({ page, context }) => {
  await login(page);
  await context.setOffline(true);
  await page.getByTestId('product-tile').first().click();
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
