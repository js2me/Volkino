const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

async function play(page) {
  await page.goto('/');
  await expect(page.locator('.home-intro')).toBeVisible();
  await page.locator('[data-view="torrents"]').click();
  await page.locator('#content .torrent').first().click();
  await page.locator('.file-card').first().click();
  await expect.poll(() => page.locator('#video').evaluate(video => video.currentTime)).toBeGreaterThan(.1);
}

test('remote changes speed, cancels a choice with Back and remembers normal speed', async ({ page }) => {
  await play(page);
  const rate = page.locator('#player-rate');
  const video = page.locator('#video');
  const dialog = page.getByRole('dialog');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect(rate).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('option', { name: '1×', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(rate).toBeFocused();
  await expect(video).toHaveJSProperty('playbackRate', 1);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(rate).toBeFocused();
  await expect(video).toHaveJSProperty('playbackRate', 1.25);
  await expect(video).toHaveJSProperty('paused', false);
  await expect(page.locator('#player-rate-status')).toHaveText('1,25×');
  await play(page);
  await expect(video).toHaveJSProperty('playbackRate', 1.25);
  await page.keyboard.press('ArrowUp');
  await rate.click();
  await dialog.getByRole('option', { name: '1×', exact: true }).click();
  await expect(page.locator('#player-rate-status')).toHaveCount(0);
  await play(page);
  await expect(video).toHaveJSProperty('playbackRate', 1);
});

test('sleep countdown survives switching episodes, pauses hidden playback and resumes on OK', async ({ page }) => {
  await page.clock.install();
  await play(page);
  const sleep = page.locator('#player-sleep');
  const countdown = page.locator('#player-sleep-status');
  const video = page.locator('#video');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(sleep).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(sleep).toBeFocused();
  await expect(countdown).toContainText('Пауза через');
  await page.keyboard.press('Escape');
  await page.clock.fastForward(120000);
  await page.keyboard.press('ArrowDown');
  await page.locator('.episode-card').nth(1).click();
  await expect(page.locator('#playing-title')).toHaveText('2 серия');
  await expect(video).toHaveJSProperty('paused', false);
  // play() clears paused before the second episode can render. Advance the
  // simulated clock only after playback has armed the overlay timeout.
  await expect.poll(() => video.evaluate(v => v.readyState >= 3 && v.currentTime > .1)).toBe(true);
  await expect(page.locator('#playing-status')).toHaveText('');
  await expect(countdown).toHaveText(/Пауза через (3:00|2:5\d)/);
  await page.clock.fastForward(10000);
  await expect(page.locator('#player-controls')).toBeHidden();
  await page.clock.fastForward(170000);
  await expect(video).toHaveJSProperty('paused', true);
  await expect(page.locator('#playing-status')).toHaveText('Пауза по таймеру сна');
  await expect(countdown).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(video).toHaveJSProperty('paused', false);
  await page.keyboard.press('ArrowUp');
  await expect(sleep).toHaveValue('0');
});

test.describe('touch controls', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });
  test('a paused video stays paused when changing speed and cancelling sleep in landscape', async ({ page }) => {
    await play(page);
    const video = page.locator('#video');
    const dialog = page.getByRole('dialog');
    await page.locator('#touch-pause').tap();
    await page.getByRole('button', { name: 'Настройки плеера' }).tap();
    await expect(page.locator('#player-options-close')).toBeInViewport({ ratio: 1 });
    await page.locator('#player-rate').tap();
    await dialog.getByRole('option', { name: '0,75×' }).tap();
    await expect(video).toHaveJSProperty('playbackRate', .75);
    await page.locator('#player-sleep').tap();
    await dialog.getByRole('option', { name: '30 мин' }).tap();
    await expect(page.locator('#player-sleep-status')).toBeVisible();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('#player-sleep').tap();
    await dialog.getByRole('option', { name: 'Выключен' }).tap();
    await page.locator('#player-options-close').tap();
    await expect(page.locator('#player-sleep-status')).toHaveCount(0);
    await expect(video).toHaveJSProperty('paused', true);
  });
});
