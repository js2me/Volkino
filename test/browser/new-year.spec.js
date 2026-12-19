const { test, expect } = require('@playwright/test');

test.use({ baseURL: 'http://127.0.0.1:32200', timezoneId: 'Europe/Moscow' });

for (const [date, before, after] of [
  ['2026-12-09', false, true],
  ['2026-12-31', true, true],
  ['2027-01-31', true, false],
]) {
  test(`New Year theme at local midnight after ${date}`, async ({ page }) => {
    await page.clock.install({ time: new Date(date + 'T23:59:00+03:00') });
    await page.clock.pauseAt(new Date(date + 'T23:59:59+03:00'));
    await page.goto('/');
    await expect(page.locator('.home-intro')).toBeVisible();

    const decorated = page.locator('#shell.new-year');
    await expect(decorated).toHaveCount(Number(before));
    await page.clock.fastForward(1000);
    await expect(decorated).toHaveCount(Number(after));
    await expect(page.locator('#main')).toHaveCSS('background-image', after ? /url\(/ : 'none');
  });
}

test('resuming the app rechecks the date and preserves focus', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2029-01-30T18:00:00+03:00'));
  await page.goto('/');
  const card = page.locator('.poster-card').first();
  await expect(card).toBeFocused();
  await expect(page.locator('#shell')).toHaveClass('new-year');

  await page.clock.setFixedTime(new Date('2029-02-02T09:00:00+03:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#shell')).not.toHaveClass('new-year');
  await expect(card).toBeFocused();
});
