const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

const hash = '0123456789abcdef0123456789abcdef01234567';
const torrent = { hash, title: 'Коллекция видео' };
// Neither the list position nor the episode number is a TorrServer file ID.
const files = [
  { id: 53, path: 'Сезон 2/Orbit.S02E03.1080p.WEB-DL.mkv' },
  { id: 17, path: 'Сезон 2/04.mkv' },
  { id: 26, path: 'Кино/Солярис.1972.1080p.mkv' },
  { id: 91, path: 'Extras/bonus.mp4' },
].map(file => ({ ...file, length: 820 * 1024 ** 2 }));
const episodes = ['2 сезон 3 серия', '2 сезон 4 серия'];
const labels = [...episodes, files[2].path, files[3].path];

async function openFiles(page, list = files) {
  await page.route('**/api/status?**', route => route.fulfill({ json: { torrent, files: list } }));
  await page.goto('/');
  await expect(page.locator('.home-intro')).toBeVisible();
  await page.locator('[data-view="torrents"]').click();
  await page.locator('#content .torrent').first().click();
  const cards = page.locator('.file-card');
  await expect(cards).toHaveCount(list.length);
  await expect(cards.first()).toBeFocused();
  return cards;
}

test('the remote toggles original paths without changing order, focus or download IDs', async ({ page }) => {
  await page.route('**/api/downloads/save', route => route.fulfill({ json: { id: 'saved' } }));
  const cards = await openFiles(page);
  const names = cards.locator('.torrent-title');
  const toggle = page.getByRole('button', { name: 'Имена файлов', exact: true });
  const save = page.locator('.save-video').nth(1);
  await expect(names).toHaveText(labels);
  await expect(save).toHaveAccessibleName('Сохранить ' + episodes[1]);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('ArrowUp');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toBeFocused();
  await expect(names).toHaveText(files.map(file => file.path));
  await expect(save).toHaveAccessibleName('Сохранить ' + files[1].path);
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).toBeFocused();
  await expect(names).toHaveText(labels);
  await page.keyboard.press('ArrowDown');
  await expect(cards.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(save).toBeFocused();
  const saving = page.waitForRequest('**/api/downloads/save');
  await page.keyboard.press('Enter');
  expect((await saving).postDataJSON()).toMatchObject({ source: 'torrent', hash, fileId: files[1].id, episodeLabel: episodes[1] });
  await expect(save).toBeDisabled();
});

test('web titles and history follow the selected episode while streaming and resume use real IDs', async ({ page }) => {
  const preloads = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/preload')) preloads.push(request.postDataJSON());
  });
  const cards = await openFiles(page);
  const video = page.locator('#video');
  const title = page.locator('#playing-title');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText(episodes[0]);
  await expect(video).toHaveAttribute('src', '/stream?hash=' + hash + '&index=' + files[0].id);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.episode-name')).toHaveText(episodes);
  await expect(page.locator('.episode-card').first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText(episodes[1]);
  await expect(video).toHaveAttribute('src', '/stream?hash=' + hash + '&index=' + files[1].id);
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0.1);
  await video.evaluate(v => { v.currentTime = 12; });
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(12);
  await page.keyboard.press('Escape');
  await expect(cards.first()).toBeFocused();
  const shortcut = page.locator('.episode-shortcut');
  await expect(shortcut).toContainText(episodes[1]);
  const toggle = page.getByRole('button', { name: 'Имена файлов', exact: true });
  await toggle.click();
  await expect(shortcut).toContainText(files[1].path);
  await toggle.click();
  await expect(shortcut).toContainText(episodes[1]);
  const history = await page.evaluate(() => JSON.parse(localStorage.getItem('tw-history')));
  expect(history).toHaveLength(2);
  expect(history[0]).toMatchObject({
    hash, fileId: files[1].id, fileName: files[1].path, torrentTitle: torrent.title, episodeLabel: episodes[1],
    link: 'magnet:?xt=urn:btih:' + hash,
  });
  expect(history[1]).toMatchObject({ hash, fileId: files[0].id, fileName: files[0].path });
  await page.reload();
  await expect(page.locator('.continue-episode').first()).toContainText(episodes[1]);
  await page.locator('[data-view="history"]').click();
  const rows = page.locator('.history-row .torrent');
  await expect(rows.locator('.torrent-title')).toHaveText([episodes[1], episodes[0]]);
  await rows.first().click();
  await expect(title).toHaveText(episodes[1]);
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(11);
  expect(preloads).toEqual([files[0], files[1], files[1]].map(file => ({ hash, index: file.id })));
});

test('the Android bridge sends readable titles but selects the next file by its original ID', async ({ page }) => {
  await page.addInitScript(() => {
    window.nativeCalls = [];
    window.TWNativePlayer = {
      play(url, title, resume, step, token, list) {
        window.nativeCalls.push({ url, title, token, episodes: JSON.parse(list) });
      },
    };
  });
  await openFiles(page);
  await page.keyboard.press('Enter');
  const calls = () => page.evaluate(() => window.nativeCalls);
  await expect.poll(calls).toHaveLength(1);
  const first = (await calls())[0];
  expect(first).toMatchObject({
    title: episodes[0], url: '/stream?hash=' + hash + '&index=' + files[0].id,
    episodes: [
      { id: files[0].id, title: episodes[0], current: true },
      { id: files[1].id, title: episodes[1], current: false },
    ],
  });
  await page.evaluate(result => window.TWAndroidPlayback(result), {
    token: first.token, position: 20, duration: 80, closed: true, nextFileId: files[1].id,
  });
  await expect.poll(calls).toHaveLength(2);
  expect((await calls())[1]).toMatchObject({
    title: episodes[1], url: '/stream?hash=' + hash + '&index=' + files[1].id,
    episodes: [
      { id: files[0].id, title: episodes[0], current: false },
      { id: files[1].id, title: episodes[1], current: true },
    ],
  });
});

test('a movie and a bonus track keep their paths with no unnecessary toggle', async ({ page }) => {
  const cards = await openFiles(page, files.slice(2));
  await expect(cards.locator('.torrent-title')).toHaveText(labels.slice(2));
  await expect(page.getByRole('button', { name: 'Имена файлов' })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('#playing-title')).toHaveText('Солярис.1972.1080p.mkv');
});

test('alternate encodes stay distinct on narrow screens, in downloads and after reload', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  const list = ['Show.S01E01.1080p.mkv', 'Шоу.1 сезон 1 серия.720p.mkv'].map((name, index) =>
    ({ id: index + 1, path: 'Сезон 1/' + name, length: files[0].length }));
  const cards = await openFiles(page, list);
  const names = ['1 сезон 1 серия · вариант 1', '1 сезон 1 серия · вариант 2'];
  await expect(cards.locator('.torrent-title')).toHaveText(names);
  await expect(cards.locator('.torrent-number')).toHaveCount(0);
  const toggle = page.getByRole('button', { name: 'Имена файлов' });
  await toggle.click();
  await expect(cards.locator('.torrent-title')).toHaveText(list.map(file => file.path));
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('.save-video').last().click();
  await expect(page.locator('.save-video').last()).toBeDisabled();
  await expect(page.locator('.save-video').last()).toHaveAttribute('title', 'В скачанном');
  await page.reload();
  await page.locator('[data-view="downloads"]').click();
  const saved = page.locator('.download-card').filter({ hasText: names[1] });
  await expect(saved).toHaveCount(1);
  await saved.getByRole('button', { name: 'Смотреть' }).click();
  await expect(page.locator('#playing-title')).toHaveText(names[1]);
  await page.keyboard.press('Escape');
  await saved.getByRole('button', { name: 'Удалить' }).click();
  await expect(saved).toHaveCount(0);
});
