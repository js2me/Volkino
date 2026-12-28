const { test, expect } = require('@playwright/test');

test.use({ baseURL: 'http://127.0.0.1:32200' });

const art = {
  contentType: 'image/svg+xml',
  body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="blue"/></svg>',
};

async function home(page, ...posters) {
  const items = posters.map((poster, i) => ({
    id: 'tmdb:movie:' + (i + 1), type: 'movie', title: 'Маяк ' + (i + 1), poster, rating: '7.4',
  }));
  await page.route('**/api/catalog/home', route => route.fulfill({
    json: { sections: [{ id: 'popular', title: 'Фильмы', items }], updatedAt: Date.now() },
  }));
  await page.goto('/');
  await expect(page.locator('.poster-card')).toHaveCount(items.length);
  return page.locator('.poster-card').first();
}

test('a damaged 200 response recovers on the focused card with its original query', async ({ page }) => {
  await page.clock.install();
  const requests = [];
  const poster = '/catalog-poster?url=' + encodeURIComponent('https://image.tmdb.org/t/p/w200/a.jpg') + '&imdb=tt123';
  await page.route('**/catalog-poster?**', route => {
    const url = new URL(route.request().url());
    requests.push(url.pathname + url.search);
    return route.fulfill(requests.length === 1 ? { contentType: 'image/jpeg', body: 'broken' } : art);
  });
  const card = await home(page, poster);
  const image = card.locator('img');
  await card.focus();
  await expect(image).toHaveCSS('visibility', 'hidden');
  await expect(card.locator('.poster-fallback')).toHaveText('М');
  await expect(card.locator('.poster-rating')).toHaveText('7.4');
  await page.clock.fastForward(6000);
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty('naturalWidth', 200);
  await expect(card).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.fastForward(60000);
  expect(requests).toEqual([poster, poster + '&retry=1']);
});

test('a reconnect resumes a suspended retry only once', async ({ page, context }) => {
  await page.clock.install();
  let attempts = 0;
  await page.route('**/filmix-poster?**', route => route.fulfill(++attempts === 1 ? { status: 503 } : art));
  const card = await home(page, '/filmix-poster?id=5');
  const image = card.locator('img');
  await expect(image).toHaveCSS('visibility', 'hidden');
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.clock.fastForward(20000);
  expect(attempts).toBe(1);
  await page.evaluate(() => window.addEventListener('online', () => { window.reconnected = true; }, { once: true }));
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => window.reconnected)).toBe(true);
  await page.clock.fastForward(3000);
  await expect(image).toHaveJSProperty('naturalWidth', 200);
  await page.clock.fastForward(20000);
  expect(attempts).toBe(2);
});

test('an outage stops automatic retries until the app returns to the foreground', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    window.failedImages = 0;
    document.addEventListener('error', event => {
      if (event.target instanceof HTMLImageElement) window.failedImages++;
    }, true);
  });
  let attempts = 0;
  await page.route('**/poster?path=**', route => route.fulfill(++attempts < 4 ? { status: 503 } : art));
  const card = await home(page, '/poster?path=%2Ft%2Fp%2Fw200%2Fa.jpg&imdb=tt123');
  const failed = () => page.evaluate(() => window.failedImages);
  await expect.poll(failed).toBe(1);
  await page.clock.fastForward(6000);
  await expect.poll(failed).toBe(2);
  await page.clock.fastForward(15000);
  await expect.poll(failed).toBe(3);
  await page.clock.fastForward(60000);
  expect(attempts).toBe(3);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(2500);
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 200);
  await expect(card.locator('img')).toBeVisible();
  expect(attempts).toBe(4);
});

test('late details replace a failed cover and backdrop, cancelling obsolete retries', async ({ page }) => {
  await page.clock.install();
  let details;
  let attempts = 0;
  await page.route('**/api/catalog/item?**', route => { details = route; });
  await page.route('**/filmix-poster?**', route => { attempts++; return route.fulfill({ status: 503 }); });
  const card = await home(page, '/filmix-poster?id=1');
  await expect(card.locator('img')).toHaveCSS('visibility', 'hidden');
  await card.click();
  const images = page.locator('#detail-summary img');
  await expect(images).toHaveCount(2);
  for (const image of await images.all()) await expect(image).toHaveCSS('visibility', 'hidden');
  const before = attempts;
  await expect.poll(() => !!details).toBe(true);
  await details.fulfill({ json: { poster: '/mock/poster/movie-1.svg' } });
  for (const image of await images.all()) {
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate(el => el.naturalWidth)).toBeGreaterThan(0);
  }
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.clock.fastForward(60000);
  expect(attempts).toBe(before);
});

test('catalog cards and Filmix preloads reject foreign or non-poster routes', async ({ page }) => {
  const foreign = 'https://invalid.example/cover.jpg';
  const attempts = [];
  await page.route('https://invalid.example/**', route => { attempts.push(route.request().url()); return route.abort(); });
  await home(page, foreign, '//invalid.example/cover.jpg', '/mock/poster/../../api/session', '/api/config', '/filmix-poster?id=1&token=secret');
  await expect(page.locator('.poster-art img')).toHaveCount(0);
  await page.route('**/api/latest?**', route => route.fulfill({ json: {
    source: 'filmix', page: 1, updatedAt: Date.now(),
    items: [1, 2].map(id => ({ id: 'filmix:' + id, filmixId: id, title: 'Маяк', poster: foreign, type: 'movie' })),
  } }));
  await page.route('**/api/filmix/details?**', route => route.fulfill({ json: {
    id: Number(new URL(route.request().url()).searchParams.get('id')),
    title: 'Маяк', description: 'Подробности', poster: foreign,
    genres: [], countries: [], actors: [], directors: [],
  } }));
  await page.locator('#nav-latest').click();
  await expect(page.locator('.latest-description')).toHaveText('Подробности');
  await expect(page.locator('.latest-preview img')).toHaveCount(0);
  expect(attempts).toEqual([]);
});

test('Filmix does not reload broken artwork on every metadata response and can prefetch it after moving', async ({ page }) => {
  await page.clock.install();
  const items = [1, 2, 3, 4, 5].map(id => ({
    id: 'filmix:' + id, filmixId: id, title: 'Маяк ' + id, type: 'movie',
    poster: id === 1 || id === 3 ? '/filmix-poster?id=' + id : '',
  }));
  const details = new Map();
  const requests = [];
  await page.route('**/api/latest?**', route => route.fulfill({ json: {
    source: 'filmix', page: 1, updatedAt: Date.now(), items,
  } }));
  await page.route('**/api/filmix/details?**', route => {
    details.set(Number(new URL(route.request().url()).searchParams.get('id')), route);
  });
  await page.route('**/filmix-poster?**', route => {
    requests.push(new URL(route.request().url()).searchParams.get('id'));
    return route.fulfill({ status: 503 });
  });
  await page.goto('/');
  await page.locator('#nav-latest').click();
  await expect(page.locator('.latest-preview img')).toHaveCSS('visibility', 'hidden');
  await expect.poll(() => requests.includes('3')).toBe(true);
  for (const id of [1, 2, 3, 4]) {
    await expect.poll(() => details.has(id)).toBe(true);
    await details.get(id).fulfill({ json: {
      ...items[id - 1], id, genres: [], countries: [], actors: [], directors: [],
    } });
  }
  expect(requests).toEqual(['1', '3']);
  await page.locator('.latest-row').nth(1).focus();
  await expect.poll(() => requests.filter(id => id === '3').length).toBe(2);
});
