import { test, expect } from './fixtures';
import { E2E_API_URL } from './env';

test.describe('Owner Auth & Recovery E2E Flow', () => {
  const currentPin = '482715';
  const newPin = '982143';

  test.beforeAll(async ({ request }) => {
    // Ensure admin user (ID 1) has currentPin set
    let loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin: currentPin },
    });

    if (!loginRes.ok()) {
      loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
        data: { userId: 1, pin: '1234' },
      });
      if (loginRes.ok()) {
        const cookieLine = loginRes.headers()['set-cookie'];
        await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
          headers: cookieLine ? { Cookie: cookieLine } : {},
          data: { currentPin: '1234', newPin: currentPin },
        });
      }
    }
  });

  test.afterAll(async ({ request }) => {
    // Restore admin PIN to currentPin so other test suites or subsequent runs find standard PIN
    const loginRes = await request.post(`${E2E_API_URL}/api/auth/login-pin`, {
      data: { userId: 1, pin: newPin },
    });
    if (loginRes.ok()) {
      const cookieLine = loginRes.headers()['set-cookie'];
      await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
        headers: cookieLine ? { Cookie: cookieLine } : {},
        data: { currentPin: newPin, newPin: currentPin },
      });
    }
  });

  test('UI Login -> ShiftsSettings Recovery Enrollment -> Explicit Logout -> UI Recovery Flow -> New PIN Verification', async ({
    page,
  }) => {
    // 1. UI Login with explicit submit
    await page.goto('/');

    // With direct owner selection, owner PIN entry is activated directly;
    // if user selection list is rendered, click Admin button
    const userSelectBtn = page.getByRole('button', { name: /Admin/ });
    if (await userSelectBtn.isVisible().catch(() => false)) {
      await userSelectBtn.click();
    }

    for (const digit of currentPin) {
      await page.getByRole('button', { name: digit, exact: true }).click();
    }
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await expect(page.getByTestId('pos-screen')).toBeVisible({ timeout: 15000 });

    // 2. Navigate to Settings -> ShiftsSettings to enroll recovery code
    const settingsLink = page.locator('a[href="#/settings"]').first();
    if (await settingsLink.isVisible().catch(() => false)) {
      await settingsLink.click();
    } else {
      await page.evaluate(() => {
        window.location.hash = '#/settings';
      });
    }

    // Select Shifts & Permissions tab
    const shiftsTab = page.getByRole('button', { name: /الورديات والصلاحيات/i });
    await expect(shiftsTab).toBeVisible({ timeout: 15000 });
    await shiftsTab.click();

    // Click on enroll button
    const enrollBtn = page.getByRole('button', { name: /توليد رمز استعادة جديد/i });
    await expect(enrollBtn).toBeVisible();
    await enrollBtn.click();

    // Modal must appear
    await expect(page.getByText('توليد رمز استعادة المالك')).toBeVisible();

    // Enter current PIN and generate
    const pinInput = page.locator('input[type="password"]');
    await pinInput.fill(currentPin);
    await page.getByRole('button', { name: 'توليد الرمز' }).click();

    // Verify generated code is displayed
    const codeElement = page.locator('span[dir="ltr"]');
    await expect(codeElement).toBeVisible();
    const recoveryCode = await codeElement.textContent();
    expect(recoveryCode).toMatch(/^REC(-[0-9A-F]{4}){8}$/i);

    // Close modal
    await page.getByRole('button', { name: 'تم الحفظ والإغلاق' }).click();
    await expect(page.getByText('توليد رمز استعادة المالك')).not.toBeVisible();

    // 3. Explicitly log out from UI
    const logoutBtn = page.locator('button[title="خروج"]');
    await expect(logoutBtn).toBeVisible();
    await logoutBtn.click();

    // 4. Assert returned to login screen
    await expect(page.getByRole('button', { name: 'دخول', exact: true })).toBeVisible();

    // Open recovery modal from login screen
    const recoveryBtn = page.getByRole('button', { name: /استعادة رمز المالك/i });
    await expect(recoveryBtn).toBeVisible();
    await recoveryBtn.click();
    await expect(page.getByRole('heading', { name: 'استعادة رمز المالك' })).toBeVisible();

    // Fill recovery inputs
    await page.getByPlaceholder('REC-XXXX-XXXX-XXXX-XXXX').fill(recoveryCode!.trim());
    const pinInputs = page.getByPlaceholder('••••••');
    await pinInputs.nth(0).fill(newPin);
    await pinInputs.nth(1).fill(newPin);

    // Submit recovery
    await page.getByRole('button', { name: /استعادة ودخول/ }).click();

    // Successfully authenticated and entered application
    const logoutBtnAfterRecovery = page.locator('button[title="خروج"]');
    await expect(logoutBtnAfterRecovery).toBeVisible({ timeout: 15000 });

    // 5. Explicitly log out and verify immediate login with the new PIN
    await logoutBtnAfterRecovery.click();
    await expect(page.getByRole('button', { name: 'دخول', exact: true })).toBeVisible();

    for (const digit of newPin) {
      await page.getByRole('button', { name: digit, exact: true }).click();
    }
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await expect(page.locator('button[title="خروج"]')).toBeVisible({ timeout: 15000 });
  });
});
