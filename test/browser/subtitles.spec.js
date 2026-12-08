const { test, expect } = require('@playwright/test');
test.use({ baseURL: 'http://127.0.0.1:32200' });

const subtitlesOff = /выключ/i;

async function chooseSubtitle(page, name) {
  await page.locator('#player-subtitles').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('option', { name }).click();
  await expect(dialog).toHaveCount(0);
}

test('remote menu selects and disables real browser text tracks, including a single default track', async ({ page }) => {
  await page.goto('/');
  await page.locator('.home-section .poster-card').first().click();
  await page.locator('.detail-torrents .torrent').first().click();
  await page.locator('.file-card').first().click();
  await expect.poll(() => page.locator('#video').evaluate(v => v.currentTime)).toBeGreaterThan(.1);
  await page.keyboard.press('ArrowUp');
  const select = page.locator('#player-subtitles');
  await expect(select).toBeDisabled();
  await page.locator('#video').evaluate(video => {
    const ru = video.addTextTrack('subtitles', 'Русские', 'ru');
    ru.addCue(new VTTCue(0, 40, 'Тест субтитров')); ru.mode = 'showing';
  });
  await expect(select).toBeEnabled();
  await expect(select.locator('option:checked')).toHaveText('Русские');
  const dialog = page.getByRole('dialog');
  const option = name => dialog.getByRole('option', { name });
  const modes = () => page.locator('#video').evaluate(video => Array.from(video.textTracks, track => track.mode));
  await select.focus();
  await page.keyboard.press('Enter');
  await expect(option('Русские')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(option(subtitlesOff)).toBeFocused();
  expect(await modes()).toEqual(['showing']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(select).toBeFocused();
  expect(await modes()).toEqual(['showing']);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(select).toBeFocused();
  expect(await modes()).toEqual(['disabled']);
  await page.locator('#video').evaluate(video => {
    const en = video.addTextTrack('captions', 'English SDH', 'en');
    en.addCue(new VTTCue(0, 40, 'Subtitle test'));
  });
  await chooseSubtitle(page, 'English SDH');
  await expect(select).toBeFocused();
  expect(await modes()).toEqual(['disabled', 'showing']);
  await chooseSubtitle(page, subtitlesOff);
  expect(await modes()).toEqual(['disabled', 'disabled']);
  await page.keyboard.press('Escape'); await expect(page.locator('#player')).toBeVisible();
});

test('LG embedded subtitles use the native media service, including explicit off from an unknown default', async ({ page }) => {
  await page.route('**/api/config', async route => {
    const config = await (await route.fetch()).json();
    await route.fulfill({json:{...config,webosSubtitles:true}});
  });
  await page.addInitScript(() => Object.defineProperty(HTMLMediaElement.prototype, 'mediaId', {get:()=> '_movie'}));
  let state={mediaId:'_movie',tracks:[{index:0,label:'Русские'},{index:2,label:'English'}],enabled:null,selected:null};
  const choices=[];
  let pending;
  await page.route('**/api/subtitles*', async route => {
    if(route.request().method()==='POST'){
      const {index}=route.request().postDataJSON();choices.push(index);
      state={...state,enabled:index>=0,selected:index>=0?index:state.selected};
      if (choices.length === 1) { pending = route; return; }
    }
    await route.fulfill({json:state});
  });
  await page.goto('/');
  await page.locator('.home-section .poster-card').first().click();
  await page.locator('.detail-torrents .torrent').first().click();
  await page.locator('.file-card').first().click();
  await expect.poll(() => page.locator('#video').evaluate(v => v.currentTime)).toBeGreaterThan(.1);
  await page.keyboard.press('ArrowUp');
  const select = page.locator('#player-subtitles');
  await expect(select).toBeEnabled();
  await chooseSubtitle(page, subtitlesOff);
  await expect.poll(() => choices.slice()).toEqual([-1]);
  await expect(select).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('option', { name: 'Авто' })).toBeDisabled();
  await pending.fulfill({json:state});
  await expect(select.locator('option:checked')).toHaveText(subtitlesOff);
  await dialog.getByRole('option', { name: 'English' }).click();
  await expect.poll(() => choices.slice()).toEqual([-1,2]);
  await expect(select).toBeFocused();
  await expect(select.locator('option:checked')).toHaveText('English');
});

test('app-rendered subtitles use a bounded text overlay and honor cue end times and off', async ({ page }) => {
  await page.route('**/api/config', async route => {const c=await(await route.fetch()).json();await route.fulfill({json:{...c,webosSubtitles:true}});});
  await page.addInitScript(()=>Object.defineProperty(HTMLMediaElement.prototype,'mediaId',{get:()=> '_movie'}));
  let enabled=true;
  await page.route('**/api/subtitles*',async route=>{
    if(route.request().method()==='POST')enabled=route.request().postDataJSON().index>=0;
    await route.fulfill({json:{mediaId:'_movie',tracks:[{index:0,label:'Русские',renderable:true}],renderer:'app',enabled,selected:0}});
  });
  await page.route('**/api/subtitle-cues?*',route=>route.fulfill({json:{cues:[{start:0,end:2,text:'вы должны взять её сами.'}]}}));
  await page.goto('/');await page.locator('.home-section .poster-card').first().click();await page.locator('.detail-torrents .torrent').first().click();await page.locator('.file-card').first().click();
  const overlay=page.locator('#player-subtitle-text');await expect(overlay).toHaveText('вы должны взять её сами.');
  const style=await overlay.evaluate(e=>({width:e.getBoundingClientRect().width,font:parseFloat(getComputedStyle(e).fontSize),color:getComputedStyle(e).color,html:e.innerHTML}));
  expect(style.font).toBeLessThan(45);expect(style.width).toBeLessThan(1600);expect(style.color).toBe('rgb(255, 255, 255)');expect(style.html).not.toContain('<font');
  await expect(overlay).toBeEmpty();
  await page.keyboard.press('ArrowUp');
  await chooseSubtitle(page, subtitlesOff);
  await expect.poll(() => enabled).toBe(false);
  await expect(overlay).toBeEmpty();
});

test('LG restores the selected subtitle when opening another episode', async ({ page }) => {
  await page.route('**/api/config', async route => {
    const config = await (await route.fetch()).json();
    await route.fulfill({json:{...config,webosSubtitles:true}});
  });
  await page.addInitScript(() => {
    const ids = new WeakMap();
    document.addEventListener('loadedmetadata', ({target}) => {
      if (target instanceof HTMLVideoElement) {
        const index = new URL(target.currentSrc).searchParams.get('index');
        ids.set(target, '_episode' + index);
      }
    }, true);
    Object.defineProperty(HTMLMediaElement.prototype, 'mediaId', {get() { return ids.get(this); }});
  });
  const states = {
    _episode1: {mediaId:'_episode1',tracks:[{index:0,label:'Русские'},{index:2,label:'English'}],enabled:true,selected:0},
    _episode2: {mediaId:'_episode2',tracks:[{index:3,label:'English'},{index:6,label:'Русские'}],enabled:true,selected:6},
  };
  const requests = [];
  await page.route('**/api/subtitles*', async route => {
    if (route.request().method() === 'POST') {
      const {mediaId,index} = route.request().postDataJSON();
      requests.push({mediaId,index});
      Object.assign(states[mediaId], {enabled:index >= 0,selected:index});
      await route.fulfill({json:states[mediaId]});
    } else {
      const mediaId = new URL(route.request().url()).searchParams.get('mediaId');
      await route.fulfill({json:states[mediaId]});
    }
  });
  await page.goto('/');
  await page.locator('.home-section .poster-card').first().click();
  await page.locator('.detail-torrents .torrent').first().click();
  await page.locator('.file-card').first().click();
  await expect.poll(() => page.locator('#video').evaluate(v => v.currentTime)).toBeGreaterThan(.1);
  await page.keyboard.press('ArrowUp');
  await chooseSubtitle(page, 'English');
  await expect.poll(() => requests.slice()).toEqual([{mediaId:'_episode1',index:2}]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  await page.locator('.episode-card').nth(1).click();
  await expect(page.locator('#playing-title')).toHaveText('Серия 2.mp4');
  await expect.poll(() => requests).toEqual([{mediaId:'_episode1',index:2},{mediaId:'_episode2',index:3}]);
  await page.keyboard.press('ArrowUp');
  await page.locator('#player-subtitles').click();
  await expect(page.getByRole('dialog').getByRole('option', { name: 'English' })).toBeFocused();
});
