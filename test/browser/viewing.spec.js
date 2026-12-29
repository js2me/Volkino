const { test, expect } = require('@playwright/test');

test.use({ baseURL: 'http://127.0.0.1:32200' });

const hash = '0123456789abcdef0123456789abcdef01234567';
function entry(fileId, position, extra = {}) {
  return {
    hash, fileId, position, duration: 100, updated: Date.now(),
    link: 'magnet:?xt=urn:btih:' + hash,
    title: 'Серия ' + fileId, torrentTitle: 'Сериал',
    fileName: 'Демонстрационный сезон/Серия ' + fileId + '.mp4',
    ...extra,
  };
}

async function seed(page, entries) {
  await page.addInitScript(items => {
    if (localStorage.getItem('tw-history') === null)
      localStorage.setItem('tw-history', JSON.stringify(items));
  }, entries);
}

function read(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('tw-history')));
}

test('continue watching survives a catalog outage, excludes finished videos and limits after filtering', async ({ page }) => {
  await seed(page, [
    entry(1, 95, { title: 'Фильм.mkv', fileName: 'Фильм.mkv' }),
    entry(2, 0),
    entry(3, 10, { completed: true, title: 'Драма.mp4', fileName: 'Драма.mp4' }),
    ...Array.from({ length: 9 }, (_, i) => entry(i + 4, 4, {
      hash: i ? String(i).repeat(40) : hash,
    })),
  ]);
  await page.goto('/?mock=error');
  await expect(page.locator('#content')).toContainText('Подборки временно недоступны');
  const cards = page.locator('.continue-card');
  await expect(cards).toHaveCount(8);
  await expect(cards.first()).toContainText('4 серия');
  await expect(cards.last()).toContainText('11 серия');
  await cards.first().click();
  await expect.poll(() => page.locator('#video').evaluate(v => v.currentTime)).toBeGreaterThan(3);
});

test('home restores the next episode from old history without starting playback or modifying history', async ({ page }) => {
  const entries = [entry(2, 97), entry(1, 99), entry(3, 0)];
  await seed(page, entries);
  const starts = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/add') starts.push(request.url());
  });
  await page.goto('/');
  const card = page.locator('.continue-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Следующая серия');
  await expect(card).toContainText('3 серия');
  await expect(page.locator('#player')).toBeHidden();
  expect(starts).toHaveLength(0);
  expect(await read(page)).toEqual(entries);
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#playing-title')).toHaveText('3 серия');
});

test('home keeps one card for a series and separates its name, artwork, episode and time', async ({ page }) => {
  const entries = [
    entry(2, 48, { torrentTitle: 'Бегущий по лезвию 2099 / Blade Runner 2099 [S01] WEB-DL', poster: '/mock/poster/tv-1.svg' }),
    entry(1, 30),
  ];
  await seed(page, entries);
  await page.goto('/');
  const card = page.locator('.continue-card');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.continue-name')).toHaveText('Бегущий по лезвию 2099');
  await expect(card.locator('.continue-episode')).toContainText('2 серия');
  await expect(card.locator('img')).toHaveAttribute('src', entries[0].poster);
  await expect(card.locator('.continue-action')).toContainText('0:48');
  await expect(card.locator('.continue-track span')).toHaveAttribute('style', /48%/);
  for (const [width, height] of [[1920, 1080], [1280, 720], [360, 740]]) {
    await page.setViewportSize({width, height});
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test('history filters and undo work with the remote and BACK cancels clearing all entries', async ({ page }) => {
  const entries = [entry(1, 95), entry(2, 15), entry(3, 0), entry(4, 1, { completed: true })];
  await seed(page, entries);
  await page.goto('/');
  await page.locator('[data-view="history"]').click();
  const rows = page.locator('.history-screen .torrent');
  await expect(rows.first()).toBeFocused();
  const filters = page.getByRole('group', { name: 'Прогресс просмотра' }).getByRole('button');
  await expect(filters).toHaveText(['Все 4', 'В процессе 1', 'Просмотрено 2', 'Не начато 1']);
  await filters.nth(1).focus();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('2 серия');
  await page.keyboard.press('ArrowDown');
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Удалить из истории 2 серия' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Отменить' })).toBeFocused();
  expect(await read(page)).toEqual(entries.filter(item => item.fileId !== 2));
  await page.keyboard.press('Enter');
  await expect(rows.first()).toBeFocused();
  expect(await read(page)).toEqual(entries);

  await filters.nth(2).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Просмотрено');
  await filters.nth(3).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('3 серия');
  const clear = page.getByRole('button', { name: 'Очистить историю' });
  await clear.click();
  await expect(page.getByRole('button', { name: 'Отмена' })).toBeFocused();
  await page.evaluate(() => window.TWAndroidBack());
  await expect(clear).toBeFocused();
  expect(await read(page)).toEqual(entries);
  await clear.click();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Удалить всё' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-view="history"]')).toBeFocused();
  expect(await read(page)).toEqual([]);
});

test('replaying a finished video starts at zero and BACK restores the selected history filter', async ({ page }) => {
  await seed(page, [entry(1, 10), entry(2, 95)]);
  await page.goto('/');
  await page.locator('[data-view="history"]').click();
  const filter = page.getByRole('button', { name: 'Просмотрено 1', exact: true });
  await filter.click();
  const row = page.locator('.history-screen .torrent');
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.locator('#playing-title')).toHaveText('2 серия');
  const position = () => page.locator('#video').evaluate(v => v.currentTime);
  await expect.poll(position).toBeGreaterThan(0.1);
  expect(await position()).toBeLessThan(5);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toBeFocused();
});

test('torrent shortcut skips watched files, plays only on OK and resumes a partial episode', async ({ page }) => {
  await seed(page, [entry(1, 95), entry(2, 0, { completed: true })]);
  await page.goto('/');
  await page.locator('[data-view="torrents"]').click();
  await page.locator('#content .torrent').first().click();
  const shortcut = page.locator('.episode-shortcut');
  await expect(shortcut).toBeFocused();
  await expect(shortcut).toContainText('3 серия');
  await expect(page.locator('#player')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(page.locator('#playing-title')).toHaveText('3 серия');
  const video = page.locator('#video');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0.1);
  // Settings persist in the mock server across specs. Use the actual remote step.
  const step = parseInt(await page.locator('#player-seek-step').textContent(), 10);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThanOrEqual(step);
  await page.keyboard.press('Escape');
  await expect(shortcut).toContainText('Продолжить с');
  await expect(shortcut).toBeFocused();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tw-history'))[0].position);
  expect(saved).toBeGreaterThanOrEqual(step);
  await page.keyboard.press('Enter');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThanOrEqual(saved - 0.1);
});

test('Filmix shortcut follows season and voice without automatically playing', async ({ page }) => {
  const online = { source: 'filmix', hash: '', filmixId: 101, link: 'filmix:101', voice: 'Оригинал' };
  await seed(page, [entry(20002, 11, { ...online, season: 2 }), entry(10001, 96, { ...online, season: 1 })]);
  await page.goto('/');
  await page.locator('#nav-latest').click();
  await page.locator('[data-latest-id="filmix:101"]').click();
  const shortcut = page.locator('.episode-shortcut');
  await expect(shortcut).toBeFocused();
  await expect(shortcut).toContainText('Продолжить с 0:11');
  await expect(shortcut).toContainText('Сезон 2/Серия 2');
  await expect(page.locator('#filmix-season')).toHaveValue('2');
  await expect(page.locator('#filmix-voice')).toHaveValue('Оригинал');
  await page.locator('#filmix-season').selectOption('1');
  await expect(shortcut).toContainText('Следующая серия');
  await expect(shortcut).toContainText('Сезон 1/Серия 2');
  await page.locator('#filmix-voice').selectOption('Дубляж');
  await expect(page.locator('#player')).toBeHidden();
  const play = page.waitForRequest(request => request.url().endsWith('/api/filmix/play'));
  await shortcut.click();
  expect((await play).postDataJSON()).toMatchObject({ fileId: 10002, voice: 'Дубляж' });
});

test.describe('narrow touch screen', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

  test('a tap can resume a series on a small screen without horizontal scrolling', async ({ page }) => {
    await seed(page, [entry(4, 9)]);
    await page.goto('/');
    await page.locator('[data-view="torrents"]').tap();
    await page.locator('#content .torrent').first().tap();
    const shortcut = page.locator('.episode-shortcut');
    await expect(shortcut).toContainText('4 серия');
    expect(await page.locator('#main').evaluate(main => main.scrollWidth <= main.clientWidth)).toBe(true);
    await shortcut.tap();
    await expect(page.locator('#playing-title')).toHaveText('4 серия');
    await expect.poll(() => page.locator('#video').evaluate(v => v.currentTime)).toBeGreaterThan(8);
  });

  test('removing the last item remains reversible and the deletion survives reload', async ({ page }) => {
    const title = 'Оченьдлинноеназвание'.repeat(4) + '.mkv';
    await seed(page, [entry(1, 15, { title, fileName: title })]);
    await page.goto('/');
    await page.locator('[data-view="history"]').tap();
    const remove = page.locator('.history-remove');
    const fits = () => page.locator('#main').evaluate(main => main.scrollWidth <= main.clientWidth);
    await expect(remove).toBeVisible();
    await expect(page.locator('.history-screen .torrent-title')).toHaveText(title);
    expect(await fits()).toBe(true);
    await remove.tap();
    await expect(page.locator('.history-screen .torrent')).toHaveCount(0);
    await expect(page.locator('.history-screen')).not.toContainText('Оченьдлинноеназвание');
    expect(await fits()).toBe(true);
    await page.locator('.history-undo').tap();
    await remove.tap();
    await page.reload();
    await page.locator('[data-view="history"]').tap();
    await expect(page.locator('.history-screen')).toContainText('История пока пуста');
    await expect(page.locator('.history-undo')).toHaveCount(0);
  });
});
