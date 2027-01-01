const { test, expect } = require('@playwright/test');

test.use({ baseURL: 'http://127.0.0.1:32200' });

async function openHome(page) {
  await page.goto('/');
  await expect(page.locator('.poster-card').first()).toBeFocused();
}
async function seedList(page, count = 4) {
  await page.addInitScript(count => {
    const entries = Array.from({ length: count }, (_, index) => {
      const type = index % 2 ? 'tv' : 'movie';
      return {
        id: 'tmdb:' + type + ':' + (index + 1),
        type, title: 'Карточка ' + index, year: String(1990 + index),
        poster: '/mock/poster/' + type + '-' + (index + 1) + '.svg',
      };
    });
    localStorage.setItem('tw-watchlist', JSON.stringify(entries));
  }, count);
}

test('remote adds a card, shows its marker and reopens saved details during a catalog outage', async ({ page }) => {
  await openHome(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная история');
  const savedTitle = await page.locator('.movie-name').textContent();
  const save = page.locator('.detail-actions .watchlist-button');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await expect(save).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.poster-card').first().locator('.poster-bookmark')).toBeVisible();
  await page.locator('#nav-catalog').click();
  await expect(page.locator('.catalog-grid .poster-card').first().locator('.poster-bookmark')).toBeVisible();

  await page.goto('/?mock=error');
  await expect(page.locator('.home-screen')).toContainText('Подборки временно недоступны');
  await page.locator('#nav-watchlist').click();
  await expect(page.locator('.watchlist-screen .poster-card')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.movie-name')).toHaveText(savedTitle);
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная история');
  await expect(page.locator('#nav-watchlist')).toHaveAttribute('aria-current', 'page');
  await save.click();
  await expect(save).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'К списку', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Открыть каталог', exact: true })).toBeFocused();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tw-watchlist')))).toEqual([]);
});

test('Filmix bookmarks from the feed keep direct playback and route BACK through the selected series', async ({ page }) => {
  const searches = [];
  page.on('request', request => {
    if (/^\/api\/(filmix\/)?search$/.test(new URL(request.url()).pathname)) searches.push(request.url());
  });
  await openHome(page);
  await page.locator('#nav-latest').click();
  const series = page.locator('.latest-entry').nth(1);
  await series.locator('.latest-row').focus();
  await page.keyboard.press('ArrowRight');
  await expect(series.locator('.watchlist-button')).toBeFocused();
  await expect(page.locator('.latest-description')).toContainText('На далёком острове');
  await page.keyboard.press('Enter');
  await expect(series.locator('.watchlist-button')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tw-watchlist'))[0]))
    .toMatchObject({ id: 'filmix:101', originalTitle: 'The Last Lighthouse', description: expect.stringContaining('На далёком острове') });
  await page.reload();
  await page.locator('#nav-watchlist').click();
  const saved = page.locator('[data-catalog-id="filmix:101"]');
  await expect(saved).toBeFocused();
  await page.keyboard.press('Enter');
  await page.locator('#filmix-tab').click();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#filmix-results .torrent')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#filmix-season')).toBeVisible();
  await expect(page.locator('#nav-watchlist')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(page.locator('.movie-name')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(saved).toBeFocused();
  expect(searches.length).toBeGreaterThan(0);
  expect(searches.every(url => new URL(url).pathname === '/api/search')).toBe(true);
});

test('watchlist filters and ordering survive BACK and removal focuses a surviving neighbour', async ({ page }) => {
  await seedList(page, 30);
  await openHome(page);
  await page.locator('#nav-watchlist').click();
  const cards = page.locator('.watchlist-screen .poster-card');
  await expect(cards).toHaveCount(30);
  await page.locator('.watchlist-filters button').filter({ hasText: 'Сериалы' }).click();
  await expect(cards).toHaveCount(15);
  await page.locator('#watchlist-sort').selectOption('year');
  await expect(cards.first()).toHaveAttribute('data-catalog-id', 'tmdb:tv:30');
  const id = await cards.nth(11).getAttribute('data-catalog-id');
  await cards.nth(10).click();
  await page.locator('.detail-actions .watchlist-button').click();
  await page.keyboard.press('Escape');
  await expect(cards).toHaveCount(14);
  await expect(page.locator('#watchlist-sort')).toHaveValue('year');
  await expect(cards.nth(10)).toHaveAttribute('data-catalog-id', id);
  await expect(cards.nth(10)).toBeFocused();
  await expect(cards.nth(10)).toBeInViewport();
  await expect(page.locator('.poster-card[data-media-type="movie"]')).toHaveCount(0);
});

test('shuffle uses only filtered, loaded cards and offers another without returning to the catalog', async ({ page }) => {
  await openHome(page);
  await page.locator('#nav-catalog').click();
  await expect(page.locator('.catalog-grid .poster-card').first()).toBeVisible();
  await page.locator('#catalog-type').selectOption('tv');
  await page.locator('#catalog-year').selectOption('2024');
  await page.locator('#catalog-apply').click();
  await expect(page.locator('.catalog-summary')).toContainText('Сериалы');
  const names = await page.locator('.poster-card .poster-name').allTextContents();
  expect(names.length).toBeGreaterThan(1);
  const pick = page.locator('#pick-title');
  await pick.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.movie-name')).toBeVisible();
  const first = await page.locator('.movie-name').textContent();
  expect(names).toContain(first);
  await page.keyboard.press('ArrowUp');
  await expect(pick).toBeFocused();
  await expect(pick).toHaveText('Другой вариант');
  await page.keyboard.press('Enter');
  await expect(page.locator('.movie-name')).not.toHaveText(first);
  expect(names).toContain(await page.locator('.movie-name').textContent());
  await page.keyboard.press('Escape');
  await expect(page.locator('#catalog-year')).toHaveValue('2024');
  await expect(pick).toBeFocused();
  await expect(pick).toHaveText('Случайный выбор');
});

test('shuffle skips already drawn and removed cards and never opens the player', async ({ page }) => {
  await seedList(page);
  await openHome(page);
  await page.locator('#nav-watchlist').click();
  await page.locator('.watchlist-filters button').filter({ hasText: 'Фильмы' }).click();
  const pick = page.locator('#pick-title');
  await pick.click();
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная история');
  const name = await page.locator('.movie-name').textContent();
  await page.locator('.detail-actions .watchlist-button').click();
  await pick.click();
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная история');
  await expect(page.locator('.movie-name')).not.toHaveText(name);
  await expect(page.locator('#player')).toBeHidden();
  await expect(pick).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.watchlist-screen .poster-card')).toHaveCount(1);
  await expect(pick).toHaveCount(0);
  await expect(page.locator('.watchlist-screen .poster-card')).toBeFocused();
});

test('a failed save never reports a title as saved or breaks navigation', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'tw-watchlist') throw new DOMException('Full', 'QuotaExceededError');
      original.call(this, key, value);
    };
  });
  await openHome(page);
  await page.locator('.poster-card').first().click();
  await page.locator('.watchlist-button').click();
  await expect(page.locator('#toast')).toContainText('Хранилище');
  await expect(page.locator('.watchlist-button')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('.poster-card').first()).toBeFocused();
});

test('a 720p TV shows all menu items and a 320px layout fits the header, list and details', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await seedList(page);
  await openHome(page);
  await page.evaluate(() => document.documentElement.dataset.device = 'tv');
  expect(await page.locator('aside > nav').evaluate(nav => nav.scrollHeight - nav.clientHeight)).toBeLessThanOrEqual(1);
  await page.evaluate(() => delete document.documentElement.dataset.device);
  await page.setViewportSize({ width: 320, height: 568 });
  const fits = async () => expect(await page.locator('#main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await fits();
  await page.locator('#pick-title').click();
  await expect(page.locator('.movie-name')).toBeVisible();
  await fits();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pick-title')).toBeFocused();
  await page.locator('#nav-watchlist').click();
  await expect(page.locator('.watchlist-screen')).toBeVisible();
  await fits();
});
