import { test as base, expect } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const inject = () => {
        const style = document.createElement('style');
        style.textContent =
          '*,*::before,*::after{transition:none!important;animation:none!important;}';
        document.documentElement.appendChild(style);
      };
      if (document.documentElement) inject();
      else addEventListener('DOMContentLoaded', inject);
    });
    // eslint-disable-next-line react-hooks/rules-of-hooks
    await use(page);
  },
});
export { expect };
