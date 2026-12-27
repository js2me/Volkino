const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

async function openSearch(page) {
  await page.goto('/');
  await expect(page.locator('.home-intro')).toBeVisible();
  await page.locator('#nav-search').click();
  await expect(page.locator('#query')).toBeFocused();
}

test('recent searches replay in the original source and support remote deletion and clearing', async ({ page }) => {
  await openSearch(page);
  const query = page.locator('#query');
  const recent = page.locator('.recent-query');
  await query.fill('Дюна');
  await query.press('Enter');
  await expect(page.locator('#search-results .torrent').first()).toBeFocused();
  await query.fill('Солярис');
  await page.getByRole('button', { name: 'Filmix', exact: true }).click();
  await expect(page.locator('#content')).toContainText('Filmix · Солярис');
  await page.keyboard.press('Escape');
  await expect(query).toHaveValue('Солярис');
  await expect(page.locator('#search-results .torrent')).toHaveCount(0);

  await openSearch(page);
  await expect(recent).toHaveText([/Солярис.*Filmix/, /Дюна.*Раздачи/]);
  await page.keyboard.press('ArrowDown');
  await expect(recent.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#content')).toContainText('Filmix · Солярис');
  await page.keyboard.press('Escape');
  await expect(recent).toHaveCount(2);
  await recent.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.recent-remove').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(recent).toHaveCount(1);
  await expect(recent).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(query).toHaveValue('Дюна');
  await expect(page.locator('#search-results .torrent').first()).toContainText('Дюна');
  await page.locator('#nav-search').click();
  await page.getByRole('button', { name: 'Очистить запросы' }).click();
  await expect(query).toBeFocused();
  await openSearch(page);
  await expect(recent).toHaveCount(0);
});

test('catalog searches and drafts stay out of history and recording can be turned off', async ({ page }) => {
  await page.goto('/');
  await page.locator('.poster-card').first().click();
  await expect(page.locator('.detail-torrents .torrent').first()).toBeVisible();
  await page.locator('#nav-search').click();
  const query = page.locator('#query');
  const toggle = page.getByRole('button', { name: 'Запоминать запросы' });
  await query.fill('Ночной');
  await expect(page.locator('.search-suggestions')).toBeVisible();
  await page.locator('#nav-search').click();
  await expect(page.locator('.recent-query')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await query.fill('Только один раз');
  await query.press('Enter');
  await expect(page.locator('#search-results .torrent').first()).toBeVisible();
  await openSearch(page);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.recent-query')).toHaveCount(0);
});

for (const origin of ['search', 'details']) {
  test(origin + ' combines quality and seed filters, keeps focus on BACK and never refetches', async ({ page }) => {
    const results = [
      { title: 'Большой', quality: '1080p', size: 3000, seeders: 10 },
      { title: 'Маленький', quality: '1080i', size: 1000, seeders: 5 },
      { title: 'Без сидов', quality: '1080p', size: 2000, seeders: 0 },
      { title: 'Высокое качество', quality: 'UHD', size: 5000, seeders: 0 },
    ].map(row => ({ ...row, tracker: 'Demo', magnet: 'magnet:?xt=urn:btih:test' }));
    let searches = 0;
    await page.route('**/api/search?**', route => {
      searches++;
      return route.fulfill({ json: { results } });
    });
    if (origin === 'search') {
      await openSearch(page);
      await page.locator('#query').fill('Тест');
      await page.keyboard.press('Enter');
    } else {
      await page.goto('/');
      await page.locator('.poster-card').first().click();
      await expect(page.locator('.movie-description')).toContainText('Демонстрационная история');
    }
    const rows = page.locator('#search-results .torrent');
    const quality = page.locator('#torrent-quality');
    const seeded = page.getByRole('button', { name: 'Только с сидами' });
    const sort = page.locator('#torrent-sort');
    await expect(rows).toHaveCount(4);
    const initialSearches = searches;
    await quality.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(quality).toBeFocused();
    await expect(quality).toHaveValue('');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(quality).toHaveValue('2160');
    await expect(rows).toHaveCount(1);
    await page.keyboard.press('ArrowRight');
    await expect(seeded).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(0);
    await expect(page.locator('#search-results')).toContainText('По этим фильтрам раздач нет');
    await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
    await expect(quality).toBeFocused();
    await expect(quality).toHaveValue('');
    await expect(rows).toHaveCount(4);

    await quality.selectOption('1080');
    await seeded.click();
    await sort.selectOption('size');
    await expect(rows.locator('.torrent-title')).toHaveText(['Маленький', 'Большой']);
    await rows.last().focus();
    const scroll = await page.locator('#main').evaluate(element => element.scrollTop);
    await page.keyboard.press('Enter');
    await expect(page.locator('.file-card').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rows.last()).toBeFocused();
    await expect(rows.locator('.torrent-title')).toHaveText(['Маленький', 'Большой']);
    await expect(quality).toHaveValue('1080');
    await expect(seeded).toHaveAttribute('aria-pressed', 'true');
    await expect(sort).toHaveValue('size');
    expect(await page.locator('#main').evaluate(element => element.scrollTop)).toBe(scroll);
    expect(searches).toBe(initialSearches);
  });
}

test('recent titles and active filters fit a narrow touchscreen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 610 });
  await openSearch(page);
  const fits = async () => expect(await page.locator('#main').evaluate(main => main.scrollWidth <= main.clientWidth)).toBe(true);
  await page.locator('#query').fill('Т'.repeat(160));
  await page.keyboard.press('Enter');
  await page.locator('#torrent-quality').selectOption('1080');
  await page.locator('.torrent-seeded').click();
  await expect(page.locator('#search-results .torrent')).toHaveCount(1);
  await fits();
  await page.locator('#nav-search').click();
  await expect(page.locator('.recent-query')).toHaveCount(1);
  await fits();
});
