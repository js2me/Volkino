const { test, expect } = require('@playwright/test');

test.use({ baseURL: 'http://127.0.0.1:32200' });

async function search(page, term = '') {
  await page.goto('/');
  await expect(page.locator('.home-intro')).toBeVisible();
  await page.locator('#nav-search').click();
  const input = page.locator('#query');
  await expect(input).toBeFocused();
  if (term) await input.fill(term);
  await page.locator('#open-online').click();
  await expect(page.locator('#online-tab-all')).toBeFocused();
}
const section = (page, provider) => page.locator('.online-section[data-provider="' + provider + '"]');

test('online collection, remote selection, quality, playback and BACK without touching TorrServer', async ({ page }) => {
  const searches = [], torrents = [], plays = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/online/search') searches.push(Object.fromEntries(url.searchParams));
    if (url.pathname === '/api/online/play') plays.push(request.postDataJSON());
    if (/^\/api\/(?:add|preload|status|downloads\/save)$/.test(url.pathname)) torrents.push(url.pathname);
  });
  await search(page);
  await expect(page.locator('.online-result')).toHaveCount(9);
  expect(searches.map(q => q.provider).sort()).toEqual(['anilibria', 'archive', 'culture']);
  expect(searches.every(q => q.q === '')).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#online-tab-culture')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.online-result')).toHaveCount(8);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.online-result').first()).toBeFocused();
  await page.locator('#online-tab-all').click();
  await section(page,'anilibria').locator('.online-more').click();
  const row = page.locator('.online-result').nth(6);
  await expect(page.locator('.online-result').first()).toBeFocused();
  await row.focus();
  const scroll = await page.locator('#main').evaluate(main => main.scrollTop);
  await page.keyboard.press('Enter');
  await expect(page.locator('.file-card')).toHaveCount(4);
  await expect(page.locator('.save-video, .statusbar')).toHaveCount(0);
  await expect(page.locator('#online-quality')).toBeFocused();
  await page.locator('#online-quality').selectOption('720');
  await page.locator('.file-card').nth(1).click();
  const video = page.locator('#video');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(.2);
  expect(plays).toEqual([{provider:'anilibria',id:'107',fileId:10002,quality:720}]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.episode-shortcut')).toContainText('Продолжить');
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(page.locator('#online-tab-anilibria')).toHaveAttribute('aria-pressed','true');
  expect(await page.locator('#main').evaluate(main => main.scrollTop)).toBe(scroll);
  expect(searches).toHaveLength(3);
  await page.keyboard.press('Escape');
  await expect(page.locator('#open-online')).toBeFocused();
  await expect(page.locator('.recent-query')).toHaveCount(0);
  expect(torrents).toEqual([]);
});

test('a failed provider can retry independently and a search is replayed from recent queries', async ({ page }) => {
  let count = 0;
  await page.route('**/api/online/search?*', async route => {
    if (new URL(route.request().url()).searchParams.get('provider') === 'archive' && !count++)
      return route.fulfill({status:502,json:{error:'Недоступен Archive'}});
    return route.continue();
  });
  await search(page,'Лунная');
  const archive = section(page,'archive');
  await expect(archive).toContainText('Недоступен Archive');
  await expect(section(page,'culture').locator('.online-result').first()).toBeVisible();
  await archive.getByRole('button',{name:/Повторить/}).click();
  await expect(archive.locator('.online-result').first()).toBeVisible();
  await expect(page.locator('#online-tab-all')).toBeFocused();
  expect(count).toBe(2);
  await page.locator('#online-query').fill('Невозможный запрос');
  await page.locator('#online-query').press('Enter');
  await expect(archive).toContainText('ничего не найдено');
  await page.getByRole('button',{name:'Подборки',exact:true}).click();
  await expect(archive.locator('.online-result')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(page.locator('#query')).toHaveValue('Лунная');
  await expect(page.locator('.recent-query')).toHaveText([/Невозможный запрос.*Онлайн/,/Лунная.*Онлайн/]);
  await page.locator('.recent-query').last().click();
  await expect(page.locator('#online-query')).toHaveValue('Лунная');
});

test('details use both localized and original title, keep ratings and restore card focus', async ({ page }) => {
  const calls = [];
  await page.route('**/api/catalog/item?*', async route => {
    const response = await route.fetch();
    await route.fulfill({json:{...await response.json(), searchTitle:'Beyond the Horizon'}});
  });
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/online/search') calls.push(Object.fromEntries(url.searchParams));
  });
  await page.goto('/');
  await page.locator('.poster-card').first().click();
  await expect(page.locator('.movie-description')).toContainText('Демонстрационная');
  await page.locator('.title-info-toggle').click();
  await expect(page.locator('.title-score')).toHaveCount(2);
  await page.locator('#open-online').click();
  await expect(page.locator('[data-view="home"]')).toHaveAttribute('aria-current','page');
  await expect(section(page,'culture').locator('.online-result').first()).toBeVisible();
  expect(calls.find(q => q.provider === 'culture').q).toBe('За горизонтом');
  expect(calls.find(q => q.provider === 'archive').q).toBe('Beyond the Horizon');
  await section(page,'culture').locator('.online-result').first().click();
  await expect(page.locator('.file-card')).toHaveCount(1);
  await expect(page.locator('[data-view="home"]')).toHaveAttribute('aria-current','page');
  await page.keyboard.press('Escape');
  await expect(section(page,'culture').locator('.online-result').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#open-online')).toBeFocused();
  await expect(page.locator('.title-score')).toHaveCount(2);
  await page.locator('#nav-search').click();
  await expect(page.locator('.recent-query')).toHaveCount(0);
});

test('library connection, season and progress survive navigation, disconnect in settings', async ({ page }) => {
  const plays = [];
  page.on('request', req => {
    if (req.url().endsWith('/api/online/play')) plays.push(req.postDataJSON());
  });
  await search(page);
  await page.locator('#online-tab-jellyfin').click();
  const connect = page.getByRole('button',{name:'Подключить Jellyfin',exact:true});
  await connect.click();
  await expect(page.locator('#library-address')).toBeFocused();
  await page.locator('#library-address').fill('http://192.168.10.20:8096');
  await page.locator('#library-user').fill('home');
  await page.locator('#library-password').fill('incorrect');
  await connect.click();
  await expect(page.locator('.library-form [role="alert"]')).toContainText('Проверьте');
  await expect(page.locator('#library-password')).toHaveValue('');
  await page.locator('#library-password').fill('demo-secret');
  await connect.click();
  const results = section(page,'jellyfin').locator('.online-result');
  await expect(results.first()).toBeVisible();
  await expect(page.locator('#online-tab-jellyfin')).toBeFocused();
  await results.first().click();
  await expect(page.locator('#online-season')).toBeFocused();
  await page.locator('#online-season').selectOption('2');
  await expect(page.locator('.file-card').first()).toContainText('Сезон 2');
  await expect(page.locator('#online-quality, .save-video')).toHaveCount(0);
  await page.locator('.file-card').nth(1).click();
  const video = page.locator('#video');
  await expect.poll(() => video.evaluate(v=>v.currentTime)).toBeGreaterThan(.15);
  await video.evaluate(v=>{ v.currentTime=3; });
  await expect.poll(() => video.evaluate(v=>v.currentTime)).toBeGreaterThan(3);
  await page.keyboard.press('Escape');
  await expect(page.locator('.episode-shortcut')).toContainText('Продолжить');
  await page.locator('[data-view="history"]').click();
  const entry = page.locator('.history-row .torrent');
  await expect(entry).toContainText('Jellyfin');
  const stored = await page.evaluate(()=>JSON.stringify(localStorage));
  expect(stored).not.toContain('192.168.10.20');
  expect(stored).not.toContain('demo-secret');
  expect(stored).not.toContain('/mock/video');
  await entry.click();
  await expect.poll(() => video.evaluate(v=>v.currentTime)).toBeGreaterThan(3);
  expect(plays).toEqual(Array(2).fill({provider:'jellyfin',id:'101',fileId:9000020002,quality:0}));
  await page.keyboard.press('Escape');
  await expect(page.locator('#online-season')).toHaveValue('2');
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  await page.locator('[data-view="settings"]').click();
  await expect(page.locator('.library-form')).toContainText('home · http://192.168.10.20:8096');
  await page.getByRole('button',{name:'Отключить Jellyfin'}).click();
  await expect(connect).toBeVisible();
});

test('library forms and video lists are usable on a narrow touch screen', async ({ page }) => {
  await page.setViewportSize({width:320,height:670});
  await search(page);
  const overflowing = () => page.locator('#main').evaluate(main=>main.scrollWidth-main.clientWidth);
  await expect(page.locator('.online-result').first()).toBeVisible();
  expect(await overflowing()).toBe(0);
  await page.locator('#online-tab-emby').click();
  await expect(page.locator('#library-user')).toBeVisible();
  expect(await overflowing()).toBe(0);
  await page.locator('#library-address').fill('https://media.test');
  await page.locator('#library-user').fill('Guest');
  await page.getByRole('button',{name:'Подключить Emby'}).click();
  await section(page,'emby').locator('.online-result').first().click();
  await expect(page.locator('#online-season')).toBeVisible();
  expect(await overflowing()).toBe(0);
  await page.locator('[data-view="settings"]').click();
  await page.locator('#library-provider').selectOption('emby');
  await expect(page.locator('.library-form')).toContainText('Guest · https://media.test');
  await page.getByRole('button',{name:'Отключить Emby'}).click();
  await expect(page.getByRole('button',{name:'Подключить Emby'})).toBeVisible();
});

test('slow results cannot replace a newer query or move remote focus out of another view', async ({ page }) => {
  const pending = [];
  await page.route('**/api/online/search?*', async route => {
    const url = new URL(route.request().url());
    if(url.searchParams.get('q') === 'Старый') pending.push(route);
    else await route.continue();
  });
  await search(page,'Старый');
  await expect.poll(()=>pending.length).toBe(3);
  await page.locator('#online-query').fill('Ночной');
  await page.locator('#online-query').press('Enter');
  await expect(page.locator('.online-result').first()).toContainText('Ночной');
  await pending[0].fulfill({json:{results:[{id:'1',title:'Поздний ответ'}]}});
  await expect(page.locator('.online-screen')).not.toContainText('Поздний ответ');
  await page.keyboard.press('Escape');
  await Promise.all(pending.slice(1).map(route=>route.fulfill({json:{results:[]}})));
  await expect(page.locator('#open-online')).toBeFocused();
  await expect(page.locator('.online-screen')).toHaveCount(0);
});

test('video metadata is opt-in and matches the chosen video, not the previous catalog card', async ({page})=>{
  const lookups=[];
  page.on('request', request=>{
    const url=new URL(request.url());
    if (url.pathname==='/api/title-info') lookups.push(Object.fromEntries(url.searchParams));
  });
  await page.goto('/');
  await page.locator('.poster-card').first().click();
  await page.locator('#open-online').click();
  await page.getByRole('button',{name:'Подборки',exact:true}).click();
  await section(page,'anilibria').locator('.online-result').nth(1).click();
  await expect(page.locator('.file-card')).toHaveCount(4);
  expect(lookups).toHaveLength(0);
  await page.locator('.title-info-toggle').click();
  await expect(page.locator('.title-score')).toHaveCount(5);
  await expect(page.locator('.title-score').first()).toContainText('Голосов 344');
  await expect(page.locator('.title-facts')).toContainText('16+');
  await page.getByRole('button',{name:'Cinemeta',exact:true}).click();
  await expect(page.locator('.title-facts')).toContainText('Фантастика, драма');
  expect(lookups).toEqual([{key:'',title:'Ночной экспресс (сериал)',originalTitle:'',year:'2026',type:'tv'}]);
  await page.keyboard.press('Escape');
  await expect(page.locator('.title-info-toggle')).toHaveAttribute('aria-expanded','false');
  await page.keyboard.press('Escape');
  await expect(section(page,'anilibria').locator('.online-result').nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.title-info-toggle')).toHaveAttribute('aria-expanded','false');
});

test('source information works without an external request if the film has no year or identifier', async ({ page }) => {
  let lookups=0;
  page.on('request',req=>{if(req.url().includes('/api/title-info')) lookups++;});
  await page.route('**/api/online/post?*', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({json:{...data,year:'',info:{
      description:'Сведения из архива',ratings:[],facts:[{label:'Автор',value:'Открытая студия'}],
    }}});
  });
  await search(page);
  await section(page,'archive').locator('.online-result').first().click();
  await page.locator('.title-info-toggle').click();
  await expect(page.locator('.title-facts')).toContainText('Сведения из архива');
  await expect(page.locator('.title-facts')).toContainText('Открытая студия');
  await expect(page.locator('#title-info-panel')).toHaveAttribute('aria-busy','false');
  expect(lookups).toBe(0);
});
