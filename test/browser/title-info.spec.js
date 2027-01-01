const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

async function details(page, type = 'movie') {
  await page.goto('/');
  await page.locator('.home-section[data-media-type="' + type + '"] .poster-card').first().click();
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная история');
  const toggle = page.locator('.title-info-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  return toggle;
}

function scores() {
  return [
    { source: 'CUB', title: 'Дюна', year: '2021', ratings: [
      { name: 'TMDB', value: 7.8, scale: 10 },
      { name: 'IMDb', value: 7.9, scale: 10 },
      { name: 'Кинопоиск', value: 7.7, scale: 10 },
    ], facts: [{ label: 'Премьера', value: '15.09.2021' }], description: '<b>Текст</b>' },
    { source: 'Cinemeta', title: 'Dune', year: '2021', ratings: [
      { name: 'IMDb', value: 8, scale: 10 },
    ], facts: [{ label: 'Жанры', value: 'Drama' }], description: '' },
    { source: 'Wikidata', title: 'Дюна', year: '2021', ratings: [
      { name: 'Rotten Tomatoes', value: 83, scale: 100, unit: '%', date: '2022-11-29' },
      { name: 'Metacritic', value: 74, scale: 100 },
      { name: 'Letterboxd', value: 4.5, scale: 5 },
    ], facts: [], description: '' },
  ];
}

test('title info is opt-in and the remote can switch, collapse and restore the chosen source', async ({ page }) => {
  const requests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/title-info') requests.push(Object.fromEntries(url.searchParams));
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  const toggle = await details(page, 'tv');
  expect(requests).toEqual([]);
  await toggle.focus();
  await page.keyboard.press('Enter');
  const providers = page.locator('.title-providers button');
  await expect(page.locator('.title-score')).toHaveCount(2);
  await expect(providers).toHaveText(['Cinemeta', 'CUB']);
  expect(requests).toEqual([{
    key: 'tmdb:tv:1', title: 'За горизонтом (сериал)', originalTitle: 'За горизонтом', type: 'tv', year: '2026',
  }]);
  await expect(toggle).toBeFocused();
  await expect(page.locator('.title-facts')).toContainText('Фантастика, драма');
  await page.keyboard.press('ArrowDown');
  await expect(providers.first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(providers.last()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(providers.last()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.title-facts')).toContainText('Андрей Соколов');
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(providers.last()).toBeFocused();

  const row = page.locator('.detail-torrents .torrent').nth(1);
  await row.focus();
  const scroll = await page.locator('#main').evaluate(main => main.scrollTop);
  await page.keyboard.press('Enter');
  await expect(page.locator('.file-card').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(page.locator('.title-facts')).toContainText('Андрей Соколов');
  expect(await page.locator('#main').evaluate(main => main.scrollTop)).toBe(scroll);
  expect(requests).toHaveLength(1);
});

test('failed and partial lookups retry, keep original scales and dates, and fit a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 610 });
  let tries = 0;
  await page.route('**/api/title-info?**', route => {
    tries++;
    if (tries === 1) return route.fulfill({ status: 503, json: { error: 'Сбой сервера' } });
    return route.fulfill({ json: { sources: scores(), unavailable: tries === 2 ? ['Filmix'] : [] } });
  });
  const toggle = await details(page);
  await toggle.click();
  const status = page.locator('.title-unavailable');
  await expect(status).toContainText('Не удалось загрузить сведения');
  await status.locator('button').click();
  await expect(status).toContainText('Нет ответа от Filmix');
  await expect(toggle).toBeFocused();
  const cards = page.locator('.title-score');
  await expect(cards).toHaveCount(6);
  await expect(cards.filter({ hasText: 'IMDb' })).toContainText('8 / 10Cinemeta');
  await expect(cards.filter({ hasText: 'Rotten Tomatoes' })).toContainText('83%Wikidata · 29.11.2022');
  await expect(cards.filter({ hasText: 'Metacritic' })).toContainText('74 / 100');
  await expect(cards.filter({ hasText: 'Letterboxd' })).toContainText(/4[,.]5 \/ 5/);
  await expect(page.locator('.title-providers button')).toHaveText(['CUB', 'Cinemeta']);
  await expect(page.locator('.title-description')).toHaveText('<b>Текст</b>');
  await expect(page.locator('.title-description b')).toHaveCount(0);
  expect(await page.locator('#main').evaluate(main => main.scrollWidth <= main.clientWidth)).toBe(true);
  await status.locator('button').click();
  await expect(status).toHaveCount(0);
  await expect(cards).toHaveCount(6);
  expect(tries).toBe(3);
});

test('a late ratings response preserves focus and visibility of the selected release', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  let pending;
  await page.route('**/api/title-info?**', route => { pending = route; });
  const toggle = await details(page);
  await toggle.click();
  await expect(page.locator('#title-info-panel')).toHaveAttribute('aria-busy', 'true');
  await expect(toggle).toBeFocused();
  const row = page.locator('.detail-torrents .torrent').last();
  await row.focus();
  await expect.poll(() => !!pending).toBe(true);
  await pending.fulfill({ json: { sources: scores(), unavailable: [] } });
  await expect(page.locator('.title-score')).toHaveCount(6);
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 0.95 });
});

test('stale title information cannot replace another card or its empty state', async ({ page }) => {
  let pending;
  await page.route('**/api/title-info?**', route => {
    if (!pending) { pending = route; return; }
    return route.fulfill({ json: { sources: [], unavailable: [] } });
  });
  const toggle = await details(page);
  await toggle.click();
  await expect.poll(() => !!pending).toBe(true);
  await page.locator('#nav-home').click();
  await page.locator('.poster-card').nth(1).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  const panel = page.locator('#title-info-panel');
  await expect(panel).toContainText('Точных совпадений');
  const response = page.waitForResponse(response => response.url() === pending.request().url());
  await pending.fulfill({ json: { sources: scores(), unavailable: [] } });
  await (await response).finished();
  await expect(panel).toContainText('Точных совпадений');
  await expect(page.locator('.title-score')).toHaveCount(0);
});

for (const width of [1280, 1920]) {
  test(`details fit the TV at ${width} and keep the movie usable during a search outage`, async ({ page }) => {
    await page.setViewportSize({ width, height: width * 9 / 16 });
    await page.route('**/api/search?**', route => route.fulfill({ status: 502, json: { error: 'HTTP 502' } }));
    await details(page);
    const metadata = page.locator('.movie-metadata');
    await expect(metadata.locator('[data-rating="TMDB"]')).toHaveCount(1);
    await expect(metadata).not.toContainText(await page.locator('.movie-name').innerText());
    const poster = await page.locator('.movie-details .poster-art').boundingBox();
    const title = await page.locator('.movie-name').boundingBox();
    expect(poster.x + poster.width).toBeLessThan(title.x);
    const actions = page.locator('.detail-actions .btn');
    await expect(actions.first()).toBeFocused();
    const rows = await actions.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().y));
    expect(new Set(rows).size).toBe(1);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.title-info-toggle')).toBeFocused();
    const releases = page.locator('.detail-torrents');
    await page.locator('#torrent-tab').click();
    await expect(releases).toContainText('Поиск раздач временно недоступен.');
    await expect(releases).not.toContainText('502');
    await page.unroute('**/api/search?**');
    await releases.getByRole('button', { name: 'Повторить поиск' }).click();
    await expect(releases.locator('.torrent').first()).toBeFocused();
  });
}
