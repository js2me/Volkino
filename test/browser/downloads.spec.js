const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

test('save a video, play it without source API requests, continue from history and delete', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Скачанное', exact: true }).click();
  // The mock library belongs to the test server; remove leftovers from other tests.
  while (await page.getByRole('button', { name: 'Удалить', exact: true }).count()) {
    await page.getByRole('button', { name: 'Удалить', exact: true }).first().click();
    await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'На сервере', exact: true }).click();
  await page.locator('#content .torrent').first().click();
  await expect(page.locator('.save-video').first()).toBeVisible();
  await expect(page.locator('.file-card .torrent-title').first()).toHaveText('1 серия');
  await page.locator('.save-video').first().click();
  await expect(page.locator('.save-video').first()).toHaveAttribute('title', 'В скачанном');
  await expect(page.locator('.save-video').first()).toBeDisabled();
  await page.getByRole('button', { name: 'Скачанное', exact: true }).click();
  await expect(page.locator('.download-card')).toHaveCount(1);
  await expect(page.locator('.download-card h2')).toHaveText('1 серия');
  await expect(page.locator('.download-card')).toContainText('Доступно без интернета');
  const sourceRequests = [];
  await page.route(/\/api\/(filmix\/play|preload|status|add)/, route => {
    sourceRequests.push(route.request().url()); return route.abort();
  });
  await page.getByRole('button', { name: 'Смотреть', exact: true }).click();
  await expect(page.locator('#playing-title')).toHaveText('1 серия');
  await expect.poll(() => page.locator('#video').evaluate(video => video.currentTime)).toBeGreaterThan(0.1);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.locator('#video').evaluate(video => video.currentTime)).toBeGreaterThan(25);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'История', exact: true }).click();
  await expect(page.locator('.history-row .torrent-title')).toHaveText('1 серия');
  await page.locator('#content .torrent').first().click();
  await expect(page.locator('#playing-title')).toHaveText('1 серия');
  await expect.poll(() => page.locator('#video').evaluate(video => video.currentTime)).toBeGreaterThan(25);
  await page.keyboard.press('Escape');
  expect(sourceRequests).toEqual([]);
  await page.getByRole('button', { name: 'Скачанное', exact: true }).click();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.locator('.download-card')).toHaveCount(0);
  await expect(page.getByText('Пока ничего не скачано')).toBeVisible();
});

test('a torrent episode keeps its title and remote focus while the download progresses', async ({ page }) => {
  await page.clock.install();
  const hash = 'b'.repeat(40);
  let received = 15;
  // Chromium 68 can freeze on Object.assign when an existing MobX row is the target.
  await page.addInitScript(() => {
    const assign = Object.assign;
    Object.assign = function (target, ...sources) {
      if (target?.id === 'poll-test' && sources[0]?.id === target.id)
        throw new Error('Unsupported observable update on the TV');
      return assign(target, ...sources);
    };
  });
  await page.route('**/api/downloads', route => route.fulfill({
    json: { items: [{
      id: 'poll-test', received, total: 100, state: received === 100 ? 'ready' : 'downloading',
      url: '/mock/video.mp4', created: 100, error: '',
      identity: {
        hash, fileId: 37, title: 'Orbit.03.WEB-DL.mkv', episodeLabel: '3 серия',
        fileName: 'Orbit/Orbit.03.WEB-DL.mkv', torrentTitle: 'Орбита', link: 'magnet:?xt=urn:btih:' + hash,
      },
    }] },
  }));
  await page.goto('/');
  await page.locator('[data-view="downloads"]').click();
  const card = page.locator('.download-card');
  const cancel = card.getByRole('button', { name: 'Отменить' });
  const progress = card.getByRole('progressbar', { name: 'Скачивание 3 серия' });
  await expect(cancel).toBeFocused();
  await expect(progress).toHaveJSProperty('value', 15);
  received = 73;
  await page.clock.fastForward(2100);
  await expect(progress).toHaveJSProperty('value', 73);
  await expect(cancel).toBeFocused();
  received = 100;
  await page.clock.fastForward(2100);
  await expect(progress).toHaveCount(0);
  await expect(card.getByRole('heading')).toHaveText('3 серия');
  await expect(card).toContainText('Доступно без интернета');
  const play = card.getByRole('button', { name: 'Смотреть', exact: true });
  await play.focus();
  await page.clock.fastForward(2100);
  await expect(play).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#playing-title')).toHaveText('3 серия');
});
