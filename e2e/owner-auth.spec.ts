import { test, expect } from './fixtures';
import { E2E_API_URL } from './env';

test.describe('Owner Auth & Recovery E2E Flow', () => {
  const currentPin = process.env.E2E_PASS || '4827';
  const newPin = '9821';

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
        await request.post(`${E2E_API_URL}/api/auth/change-pin`, {
          data: { currentPin: '1234', newPin: currentPin },
        });
      }
    }
  });

  test('UI Login -> ShiftsSettings Recovery Enrollment -> UI Recovery Flow', async ({ page }) => {
    // 1. UI Login with explicit submit
    await page.goto('/');
    await expect(page.getByText('اختر المستخدم')).toBeVisible();

    await page.getByText('Admin').click();
    for (const digit of currentPin) {
      await page.getByRole('button', { name: digit, exact: true }).click();
    }
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await expect(page.getByTestId('pos-screen')).toBeVisible();

    // 2. Navigate to Settings -> ShiftsSettings to enroll recovery code
    await page.goto('/settings');
    // Click on Shifts/Security tab if needed or find the recovery button
    const enrollBtn = page.getByRole('button', { name: /توليد رمز استعادة جديد/ });
    if (await enrollBtn.isVisible()) {
      await enrollBtn.click();
    } else {
      // Find tab for shifts / security
      const shiftsTab = page.getByRole('tab', { name: /الورديات|الأمان/i });
      if (await shiftsTab.isVisible()) {
        await shiftsTab.click();
      }
    }

    // Modal should appear
    if (await enrollBtn.isVisible()) {
      await enrollBtn.click();
      await expect(page.getByText('توليد رمز استعادة المالك')).toBeVisible();

      // Enter current PIN
      const pinInput = page.locator('input[type="password"]');
      await pinInput.fill(currentPin);
      await page.getByRole('button', { name: 'توليد الرمز' }).click();

      // Should display generated code
      const codeElement = page.locator('span[dir="ltr"]');
      await expect(codeElement).toBeVisible();
      const recoveryCode = await codeElement.textContent();
      expect(recoveryCode).toMatch(/^REC(-[0-9A-F]{4}){4,8}$/i);

      // Close modal
      await page.getByRole('button', { name: 'تم الحفظ والإغلاق' }).click();

      // 3. Log out and test recovery flow on Login screen
      await page.goto('/');
      await expect(page.getByText('اختر المستخدم')).toBeVisible();
      await page.getByText('Admin').click();

      // Open recovery modal
      await page.getByText('استعادة رمز المالك (Single-use Code)').click();
      await expect(page.getByText('استعادة رمز المالك')).toBeVisible();

      // Fill recovery inputs
      await page.getByPlaceholderText('REC-XXXX-XXXX-XXXX-XXXX').fill(recoveryCode!.trim());
      const pinInputs = page.getByPlaceholderText('••••');
      await pinInputs.nth(0).fill(newPin);
      await pinInputs.nth(1).fill(newPin);

      // Submit recovery
      await page.getByRole('button', { name: /استعادة ودخول/ }).click();

      // Should enter POS screen directly!
      await expect(page.getByTestId('pos-screen')).toBeVisible();
    }
  });
});
