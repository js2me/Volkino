const {test,expect} = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

function row(n,seeders=5) {
  return {title: 'Раздача ' + n, magnet: 'magnet:?xt=urn:btih:' + String(n).repeat(40),
    size:n*1024, quality:n===3?'720p':'1080p', seeders, tracker:'Трекер'};
}

async function open(page, card) {
  await page.goto('/');
  if (card) await page.locator('.poster-card').first().click();
  else {
    await page.locator('#nav-search').click();
    await page.locator('#query').fill('Матрица');
    await page.keyboard.press('Enter');
  }
}

for (const card of [false,true]) {
  test((card?'details':'search') + ' keeps focus by hash and retains the quality filter when a slower index adds releases',async({page})=>{
    let waiting;
    await page.route('**/api/search?**', route => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has('wait')) {waiting=route;return;}
      return route.fulfill({json:{results:[row(1)],notice:'Ищем ещё раздачи…', pending:true}});
    });
    await open(page,card);
    await expect.poll(()=>!!waiting).toBe(true);
    const releases=page.locator('#search-results .torrent');
    await expect(releases).toHaveCount(1);
    await page.locator('#torrent-quality').selectOption('1080');
    await releases.first().focus();
    const changed = {...row(1),magnet:row(1).magnet+'&tr=udp://tracker'};
    await waiting.fulfill({json:{results:[row(2,30),changed,row(3)]}});
    await expect(releases).toHaveCount(2);
    await expect(releases.last()).toBeFocused();
    await expect(releases.last()).toContainText('Раздача 1');
    await expect(page.locator('#torrent-quality')).toHaveValue('1080');
    await expect(page.locator('.release-notice')).toHaveCount(0);
  });
}

test('an outage never clears a partial list and retry refreshes the same confirmed query', async({page})=>{
  const queries=[];
  let attempt=0;
  await page.route('**/api/search?**',route=>{
    const params = new URL(route.request().url()).searchParams;
    queries.push(params.get('q'));
    attempt++;
    if (attempt===1) return route.fulfill({json:{results:[row(1)],notice:'Обновляем список…',pending:true}});
    if (attempt===2) return route.fulfill({status:502,json:{error:'HTTP 502'}});
    return route.fulfill({json:{results:[row(2)]}});
  });
  await open(page,false);
  const releases=page.locator('#search-results .torrent');
  await expect(page.locator('.release-notice')).toContainText('Оставлены предыдущие результаты');
  await expect(releases).toContainText('Раздача 1');
  await page.locator('#query').fill('Другой черновик');
  await page.getByRole('button',{name:'Обновить раздачи'}).click();
  await expect(releases).toContainText('Раздача 2');
  await expect(releases).toBeFocused();
  expect(queries).toEqual(['Матрица','Матрица','Матрица']);
});

test('a late second batch cannot change the results of a different search', async({page})=>{
  let waiting;
  await page.route('**/api/search?**',route=>{
    const params=new URL(route.request().url()).searchParams;
    if (params.has('wait')) {waiting=route;return;}
    if (params.get('q')==='Матрица') return route.fulfill({json:{results:[row(1)],pending:true}});
    return route.fulfill({json:{results:[row(3)]}});
  });
  await open(page,false);
  await expect.poll(()=>!!waiting).toBe(true);
  await page.locator('#query').fill('Другое');
  await page.keyboard.press('Enter');
  const results=page.locator('#search-results');
  await expect(results).toContainText('Раздача 3');
  const done=page.waitForResponse(response=>response.url().includes('wait=1'));
  await waiting.fulfill({json:{results:[row(2)]}});
  await (await done).finished();
  await expect(results).toContainText('Раздача 3');
  await expect(results).not.toContainText('Раздача 2');
});

test('an empty exact match can open a broader manual search without recording the automatic lookup', async({page})=>{
  const routes=[];
  await page.route('**/api/search?**',route=>{
    const params=new URL(route.request().url()).searchParams;
    routes.push(params);
    return route.fulfill({json:params.has('title')?{results:[],hint:'Совпадений по названию и году не найдено.'}:{results:[row(2)]}});
  });
  await open(page,true);
  const title=await page.locator('.movie-name').innerText();
  await page.getByRole('button',{name:'Искать по названию',exact:true}).click();
  await expect(page.locator('#query')).toHaveValue(title);
  await expect(page.locator('#search-results .torrent')).toHaveCount(1);
  expect(routes.at(-1).get('q')).toBe(title);
  expect(routes.at(-1).has('year')).toBe(false);
  expect(await page.evaluate(()=>localStorage.getItem('tw-search-history'))).toBeNull();
});

test('retry without results uses the submitted query even after editing the input',async({page})=>{
  const requests=[];
  await page.route('**/api/search?**',route=>{
    const params=new URL(route.request().url()).searchParams;
    requests.push(params.get('q'));
    return route.fulfill({json:requests.length===1 ? {results:[],unavailable:true} : {results:[row(1)]}});
  });
  await open(page,false);
  const retry=page.getByRole('button',{name:'Повторить поиск'});
  await expect(retry).toBeFocused();
  await page.locator('#query').fill('Черновик');
  await retry.click();
  await expect(page.locator('#search-results .torrent')).toBeFocused();
  expect(requests).toEqual(['Матрица','Матрица']);
});

test('an empty fresh list restores focus when its cached quality filter disappears',async({page})=>{
  let waiting;
  await page.route('**/api/search?**',route=>{
    if(new URL(route.request().url()).searchParams.has('wait')){ waiting=route; return; }
    return route.fulfill({json:{results:[row(1)],pending:true}});
  });
  await open(page,true);
  await expect.poll(()=>!!waiting).toBe(true);
  await page.locator('#torrent-quality').focus();
  await waiting.fulfill({json:{results:[]}});
  await expect(page.getByRole('button',{name:'Повторить поиск'})).toBeFocused();
});

test('a slow search response never steals focus from navigation',async({page})=>{
  let waiting;
  await page.route('**/api/search?**',route=>{waiting=route;});
  await open(page,false);
  await expect.poll(()=>!!waiting).toBe(true);
  const menu=page.locator('#nav-home');
  await menu.focus();
  await waiting.fulfill({json:{results:[row(1)]}});
  await expect(page.locator('#search-results .torrent')).toHaveCount(1);
  await expect(menu).toBeFocused();
});

for (const filmix of [false,true]) {
  test((filmix?'Filmix on demand':'catalog')+' refines a visible search after delayed metadata, preserving focus by hash',async({page})=>{
    let details;
    const requests=[];
    if (filmix) await page.route('**/api/catalog/home*',route=>route.fulfill({json:{
      sections:[{id:'popular',title:'Популярное',items:[{id:'filmix:404',provider:'filmix',type:'movie',title:'Пример',year:2026}]}],
    }}));
    await page.route('**/api/catalog/item?**',route=>{details=route;});
    await page.route('**/api/search?**',route=>{
      const params=new URL(route.request().url()).searchParams;
      requests.push(params);
      return route.fulfill({json:{results:requests.length===1?[row(1)]:[row(2,50),row(1)]}});
    });
    await open(page,true);
    await expect.poll(()=>!!details).toBe(true);
    if(filmix) {
      expect(requests).toHaveLength(0);
      await page.getByRole('button',{name:'Найти раздачи'}).click();
    }
    const releases=page.locator('#search-results .torrent');
    await expect(releases).toHaveCount(1);
    await releases.first().focus();
    await details.fulfill({json:{originalTitle:'Updated title',year:2024,description:'Пример'}});
    await expect(releases).toHaveCount(2);
    await expect(releases.last()).toBeFocused();
    expect(requests).toHaveLength(2);
    expect(requests[1].get('originalTitle')).toBe('Updated title');
    expect(requests[1].get('year')).toBe('2024');
  });
}
