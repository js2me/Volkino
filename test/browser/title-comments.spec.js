const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200', viewport: { width: 1280, height: 720 } });

const query = request => Object.fromEntries(new URL(request.url()).searchParams);
const path = '**/api/title-comments?**';
const entry = { id: '1', author: 'Аня', date: '2026-05-10', text: 'Хороший фильм.', spoiler: false };
const answer = (route, items, extra) => route.fulfill({ json: { items, unavailable: false, ...extra } });

async function details(page, type = 'movie', index = 0) {
  await page.goto('/');
  await page.locator('.home-section[data-media-type="' + type + '"] .poster-card').nth(index).click();
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная');
  return page.getByRole('button', { name: 'Все комментарии', exact: true });
}

test('both preview sources load automatically and the dialog reuses them without moving focus', async ({ page }) => {
  const pending = {};
  let requests = 0;
  await page.route(path, route => { requests++; pending[query(route.request()).source] = route; });
  const toggle = await details(page);
  const info = page.locator('.title-info-toggle');
  await info.click();
  await expect(page.locator('.title-score')).toHaveCount(2);
  await expect.poll(() => Object.keys(pending).sort()).toEqual(['cub', 'kinorium']);
  await toggle.focus();
  await page.keyboard.press('Enter');
  for (const [source, route] of Object.entries(pending)) {
    expect(query(route.request())).toEqual({
      key: 'tmdb:movie:1', type: 'movie', title: 'За горизонтом', originalTitle: 'За горизонтом', year: '2026', source,
    });
  }
  const dialog = page.getByRole('dialog', { name: 'Комментарии' });
  await expect(dialog.getByRole('tab')).toHaveText(['Все', 'CUB', 'Кинориум']);
  await expect(dialog.getByRole('tab').first()).toBeFocused();
  await answer(pending.kinorium, [{ ...entry, text: 'Скрытый финал', rating: 8 }], { origin: 'ru.kinorium.com/42/' });
  await expect(dialog).toContainText('Загружаем комментарии · CUB');
  const quote = dialog.locator('.comment-entry').first();
  await expect(quote).toContainText('Кинориум · цитата');
  await expect(quote.locator('.comment-rating')).toContainText('8 / 10');
  await expect(quote).toContainText('ru.kinorium.com/42/');
  await expect(quote).toContainText('Возможен спойлер');
  await expect(quote).not.toContainText('Скрытый финал');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(quote).toContainText('Скрытый финал');
  await answer(pending.cub, [{ ...entry, likes: 21 }]);
  await expect(dialog.locator('.comment-entry')).toHaveCount(2);
  await expect(quote).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(quote).not.toContainText('Скрытый финал');
  await dialog.getByRole('tab', { name: 'CUB' }).click();
  await expect(dialog.locator('.comment-entry')).toHaveCount(1);
  await expect(dialog.locator('time')).toHaveText('10.05.2026');
  await expect(dialog.locator('.comment-rating')).toHaveCount(0);
  await expect(dialog.locator('.comment-likes')).toHaveText('21');
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(info).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.title-score')).toHaveCount(2);
  const previews = page.locator('.comment-preview');
  await expect(previews).toHaveCount(2);
  await expect(previews.first()).not.toContainText('Скрытый финал');
  await expect(previews.last()).toContainText(entry.text);
  expect(requests).toBe(2);
});

test('a failed source retries independently and distinguishes an empty result from an outage', async ({ page }) => {
  const requests = [];
  await page.route(path, route => {
    const source = query(route.request()).source;
    requests.push(source);
    if (source === 'cub') return answer(route, [entry]);
    const tries = requests.filter(id => id === 'kinorium').length;
    if (tries === 1) return route.fulfill({ status: 503, json: { error: 'Сбой' } });
    return answer(route, [], { unavailable: tries === 2 });
  });
  await (await details(page)).click();
  const retry = page.getByRole('button', { name: 'Повторить запрос · Кинориум' });
  await expect(page.locator('.comment-entry')).toContainText(entry.text);
  await retry.click();
  await expect(page.getByRole('tab', { name: 'Все' })).toBeFocused();
  await expect(retry).toBeVisible();
  await page.getByRole('tab', { name: 'Кинориум' }).click();
  await expect(page.locator('.comment-entry')).toHaveCount(0);
  await retry.click();
  await expect(page.locator('#comments-panel')).toHaveText('Комментариев пока нет.');
  await page.getByRole('tab', { name: 'Все' }).click();
  await expect(page.locator('.comment-entry')).toContainText(entry.text);
  expect(requests.sort()).toEqual(['cub', 'kinorium', 'kinorium', 'kinorium']);
});

test('episode discussions are on demand, the remote changes episodes and Android BACK respects the picker', async ({ page }) => {
  const requests = [];
  page.on('request', req => {
    if (req.url().includes('/api/title-comments?') && query(req).source === 'myshows') requests.push(query(req));
  });
  const toggle = await details(page, 'tv');
  await toggle.click();
  await expect(page.locator('.comment-entry')).toHaveCount(4);
  expect(requests).toHaveLength(0);
  await page.getByRole('tab', { name: 'По сериям' }).click();
  await expect(page.locator('.comments-episodes')).toContainText('Возможны спойлеры');
  await expect(page.locator('.comment-entry').first()).toContainText('Сезон 1, серия 1');
  await expect(page.locator('.comments-episodes small')).toHaveText('myshows.me/view/episode/19297/');
  await expect(page.locator('.comment-source')).toHaveText(['MyShows.me', 'MyShows.me']);
  await expect(page.locator('.comment-credit')).toHaveCount(0);
  await expect(page.locator('.comment-entry').last()).not.toContainText('Письмо');
  expect(requests[0]).toMatchObject({ key: 'tmdb:tv:1', type: 'tv' });
  expect(requests[0]).not.toHaveProperty('season');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.evaluate(() => window.TWAndroidBack());
  await expect(page.getByRole('combobox', { name: 'Сезон' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.comment-entry').first()).toContainText('Сезон 2, серия 1');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.comment-entry').first()).toContainText('Сезон 2, серия 2');
  expect(requests.slice(1).map(({season, episode}) => [season, episode])).toEqual([['2','1'],['2','2']]);
  await page.evaluate(() => window.TWAndroidBack());
  await expect(toggle).toBeFocused();
  await expect(page.locator('.comments-dialog')).toHaveCount(0);
});

test('an old episode cannot replace the current selection or change the active filter', async ({ page }) => {
  let late;
  let tries = 0;
  await page.route(path, route => {
    const { source, episode } = query(route.request());
    if (source === 'myshows' && episode === '2') { late = route; return; }
    if (source === 'myshows' && episode === '3' && ++tries === 1) return answer(route, [], { unavailable: true });
    return route.continue();
  });
  await (await details(page, 'tv')).click();
  const tab = page.getByRole('tab', { name: 'По сериям' });
  await tab.click();
  const episode = page.getByRole('combobox', { name: 'Серия' });
  await episode.selectOption('2');
  await expect.poll(() => !!late).toBe(true);
  await episode.selectOption('3');
  await page.getByRole('button', { name: 'Повторить запрос · MyShows.me' }).click();
  await expect(page.locator('.comment-entry').first()).toContainText('Сезон 1, серия 3');
  const cub = page.getByRole('tab', { name: 'CUB' });
  await cub.click();
  const done = page.waitForResponse(response => response.url() === late.request().url());
  await answer(late, [{ ...entry, text: 'Старая серия' }], { current: { season: 1, number: 2 } });
  await (await done).finished();
  await expect(cub).toBeFocused();
  await expect(page.locator('.comment-source').first()).toHaveText('CUB');
  await tab.click();
  await expect(episode).toHaveValue('3');
  await expect(page.locator('.comment-entry').first()).toContainText('Сезон 1, серия 3');
  expect(tries).toBe(2);
});

test('long comments scroll with the remote, load in batches and render no remote markup on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 610 });
  const harmful = '<img src="https://invalid.example/s.png"><a href="https://invalid.example">Ссылка</a>';
  const entries = Array.from({length: 22}, (_, i) => ({ ...entry, id: String(i), text: 'Отзыв ' + i }));
  entries[0] = { ...entry, author: 'Я'.repeat(72), text: harmful + 'А'.repeat(1000) + ' Конец отзыва' };
  await page.route(path, route => answer(route, query(route.request()).source === 'cub' ? entries : []));
  const toggle = await details(page, 'tv');
  await toggle.click();
  const rows = page.locator('.comment-entry');
  await expect(rows).toHaveCount(10);
  const first = rows.first();
  await expect(first).toContainText('Читать полностью');
  await expect(first).not.toContainText('Конец отзыва');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(first).toContainText('Конец отзыва');
  await expect(first.locator('a, img, script')).toHaveCount(0);
  const list = page.locator('.comments-list');
  const before = await list.evaluate(el => el.scrollTop);
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();
  expect(await list.evaluate(el => el.scrollTop)).toBeGreaterThan(before);
  for (const selector of ['.comments-dialog', '.comments-list', '.comments-tabs', '#main']) {
    expect(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.locator('.comments-more').click();
  await expect(rows).toHaveCount(20);
  await expect(rows.nth(10)).toBeFocused();
  await page.locator('.comments-more').click();
  await expect(rows).toHaveCount(22);
  await expect(rows.nth(20)).toBeFocused();
  await expect(page.locator('.comments-more')).toHaveCount(0);
  await page.getByRole('button', { name: 'Закрыть комментарии' }).click();
  await expect(toggle).toBeFocused();
});

test('late comments stay with the closed card', async ({ page }) => {
  let late;
  await page.route(path, route => {
    const { source, key } = query(route.request());
    if (source === 'cub' && key === 'tmdb:movie:1') { late = route; return; }
    return answer(route, []);
  });
  const toggle = await details(page);
  await toggle.click();
  await expect.poll(() => !!late).toBe(true);
  await page.evaluate(() => window.TWAndroidKey(461, true, false));
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('.poster-card').nth(1).click();
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная');
  await expect(page.locator('.comments-preview')).toHaveCount(0);
  const done = page.waitForResponse(response => response.url() === late.request().url());
  await answer(late, [entry]);
  await (await done).finished();
  await expect(page.locator('.comments-preview')).toHaveCount(0);
  await expect(page.locator('.movie-description')).not.toContainText(entry.text);
});

test('media library lookups use the video identity only on request, and stay hidden without an ID or year', async ({ page }) => {
  const requests = [];
  await page.route('**/api/config', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, libraries: { jellyfin: { address: 'http://127.0.0.1:9', username: 'local' } } } });
  });
  await page.route('**/api/online/post?**', async route => {
    const data = await (await route.fetch()).json();
    const year = query(route.request()).id === '101' ? '2022' : '';
    await route.fulfill({ json: { ...data, year, title: 'Тест', originalTitle: 'Test',
      info: { director: 'Иван & Анна', ratings: [], facts: [], description: 'Локальные данные' } } });
  });
  await page.route(path, route => { requests.push(query(route.request())); return answer(route, []); });
  await page.goto('/');
  await page.locator('#nav-search').click();
  await page.locator('#open-online').click();
  const rows = page.locator('.online-section[data-provider="jellyfin"] .online-result');
  await rows.first().click();
  const toggle = page.getByRole('button', { name: 'Комментарии в интернете' });
  await expect(toggle).toBeVisible();
  expect(requests).toHaveLength(0);
  await toggle.click();
  await expect.poll(() => requests.length).toBe(2);
  for (const request of requests) expect(request).toMatchObject({
    key: '', title: 'Тест', originalTitle: 'Test', year: '2022', type: 'tv', director: 'Иван & Анна',
  });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await rows.nth(1).click();
  await expect(page.locator('.title-info-toggle')).toBeVisible();
  await expect(page.locator('.title-comments-toggle')).toHaveCount(0);
  expect(requests).toHaveLength(2);
});

for (const [width, height] of [[1280, 720], [1920, 1080], [320, 610]]) {
  test('preview layout and spoiler safety at ' + width + 'x' + height, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const entries = [
      { ...entry, text: 'Текст '.repeat(200), rating: 7, author: 'Я'.repeat(100) },
      { ...entry, id: '2', text: 'Развязка', spoiler: true },
      { ...entry, id: '3' },
      { ...entry, id: '4', text: 'Финал' },
    ];
    await page.route(path, route => answer(route, query(route.request()).source === 'cub' ? entries : []));
    const toggle = await details(page);
    const previews = page.locator('.comment-preview');
    await expect(previews).toHaveCount(3);
    await expect(previews.first()).toContainText('CUB');
    await expect(previews.first()).toContainText('★ 7');
    await expect(previews.nth(1)).not.toContainText('Развязка');
    await expect(previews.nth(1)).toContainText('Скрытый спойлер');
    const rows = await previews.evaluateAll(cards => cards.map(card => card.offsetTop));
    expect(new Set(rows).size).toBe(width < 950 ? 3 : 1);
    expect(await previews.first().locator('p').evaluate(el =>
      el.clientHeight <= Math.ceil(3 * parseFloat(getComputedStyle(el).lineHeight)))).toBe(true);
    expect(await page.locator('#main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await toggle.click();
    await expect(page.locator('.comment-entry')).toHaveCount(4);
    await expect(page.locator('.comment-entry').last()).toContainText('Финал');
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
  });
}

test('a failed preview retries only that source, and empty movies hide the section', async ({ page }) => {
  const requests = [];
  await page.route(path, route => {
    const source = query(route.request()).source;
    const unavailable = source === 'cub' && !requests.includes('cub');
    requests.push(source);
    return answer(route, [], { unavailable });
  });
  await details(page);
  await page.getByRole('button', { name: 'Повторить · CUB' }).click();
  await expect(page.locator('.comments-preview')).toHaveCount(0);
  await expect(page.locator('.title-info-toggle')).toBeFocused();
  expect(requests.sort()).toEqual(['cub', 'cub', 'kinorium']);
});
