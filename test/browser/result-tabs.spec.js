const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

const matches = [{ id: 100, title: 'Маяк' }, { id: 101, title: 'Маяк (сериал)' }];

for (const card of [false, true]) {
  test((card ? 'details' : 'search') + ' loads both sources and remembers each remote selection', async ({ page }) => {
    const requests = [];
    await page.route('**/api/filmix/search?**', route => route.fulfill({ json: { results: matches } }));
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === '/api/search' || path === '/api/filmix/search') requests.push(path);
    });
    await page.goto('/');
    if (card) await page.locator('.poster-card').first().click();
    else {
      await page.locator('#nav-search').click();
      await page.locator('#query').fill('Маяк');
      await page.keyboard.press('Enter');
    }
    await expect(page.getByRole('button', { name: /^(Смотреть через Filmix|Filmix|Найти раздачи)$/ })).toHaveCount(0);
    const torrent = page.locator('#torrent-tab');
    const filmix = page.locator('#filmix-tab');
    await expect(torrent).toHaveText('Торренты (3)');
    await expect(filmix).toHaveText('Filmix (2)');
    await expect(torrent).toHaveAttribute('aria-selected', 'true');
    const initial = requests.slice();
    await torrent.focus();
    await page.keyboard.press('ArrowRight');
    await expect(filmix).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(torrent).toBeFocused();
    const torrents = page.locator('#search-results .torrent');
    const online = page.locator('#filmix-results .torrent');
    await torrents.nth(1).focus();
    await page.keyboard.press('ArrowRight');
    await expect(online.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(online.last()).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(torrents.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(online.last()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#filmix-season')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(online.last()).toBeFocused();
    expect(requests).toEqual(initial);
  });
}

test('empty releases select Filmix when it finishes', async ({ page }) => {
  let pending;
  await page.route('**/api/search?**', route => route.fulfill({ json: { results: [] } }));
  await page.route('**/api/filmix/search?**', route => { pending = route; });
  await page.goto('/');
  await page.locator('#nav-search').click();
  await page.locator('#query').fill('Маяк');
  await page.keyboard.press('Enter');
  await expect(page.locator('#search-results')).toContainText('Раздачи не найдены');
  await expect.poll(() => !!pending).toBe(true);
  await pending.fulfill({ json: { results: matches } });
  await expect(page.locator('#filmix-results .torrent').first()).toBeFocused();
  await page.locator('#torrent-tab').click();
  await expect(page.locator('#search-results')).toBeVisible();
});

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 610 } });
  test('Filmix retries separately and an empty response keeps torrent results usable', async ({ page }) => {
    let filmix = 0, torrents = 0;
    await page.route('**/api/filmix/search?**', route => route.fulfill(++filmix === 1
      ? { status: 503, json: { error: 'Недоступно' } }
      : { json: { results: [] } }));
    await page.route('**/api/search?**', route => { torrents++; return route.continue(); });
    await page.goto('/');
    await page.locator('#nav-search').tap();
    await page.locator('#query').fill('Маяк');
    await page.keyboard.press('Enter');
    await expect(page.locator('#torrent-tab')).toHaveText('Торренты (3)');
    await page.locator('#filmix-tab').tap();
    await page.getByRole('button', { name: 'Повторить', exact: true }).tap();
    await expect(page.locator('#filmix-results')).toContainText('ничего не найдено');
    await page.locator('#torrent-tab').tap();
    await expect(page.locator('#search-results .torrent')).toHaveCount(3);
    expect([torrents, filmix]).toEqual([1, 2]);
  });
});

for (const width of [320, 1280]) {
  test('search controls stay in two rows at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await page.goto('/');
    await page.locator('#nav-search').click();
    async function checkRow(left, right) {
      const a = await page.locator(left).boundingBox();
      const b = await page.locator(right).boundingBox();
      expect(b.x).toBeGreaterThan(a.x + a.width);
      expect(Math.abs(a.y - b.y)).toBeLessThan(2);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
    }
    await checkRow('#query', '.search-form [type="submit"]');
    await checkRow('#filmix-tab', '#open-online');
    await page.locator('#query').fill('Маяк');
    await page.locator('.search-form [type="submit"]').click();
    await expect(page.locator('#filmix-tab')).toBeEnabled();
    await checkRow('#filmix-tab', '#open-online');
    await page.locator('#filmix-tab').click();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#open-online')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#filmix-tab')).toBeFocused();
    await page.locator('#nav-home').click();
    await page.locator('.poster-card').first().click();
    await expect(page.locator('#filmix-tab')).toBeVisible();
    await checkRow('#filmix-tab', '#open-online');
  });
}
