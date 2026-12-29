const { test, expect } = require('@playwright/test');
const webosMedia = require('../../server/webos-media');

test.use({ baseURL: 'http://127.0.0.1:32200' });

async function openPlayer(page) {
  await page.goto('/');
  await expect(page.locator('.home-intro')).toBeVisible();
  await page.locator('[data-view="torrents"]').click();
  await page.locator('#content .torrent').first().click();
  await page.locator('.file-card').first().click();
  const video = page.locator('#video');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(.1);
  return video;
}

async function expectCentered(page, zoom) {
  const { width, height } = page.viewportSize();
  const box = await page.locator('#video').boundingBox();
  expect(box.width).toBeCloseTo(width * zoom, 1);
  expect(box.height).toBeCloseTo(height * zoom, 1);
  expect(-box.x).toBeCloseTo(box.x + box.width - width, 1);
  expect(-box.y).toBeCloseTo(box.y + box.height - height, 1);
}

test('LG zoom crops the 4K source while keeping the video surface on screen during buffering', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(HTMLMediaElement.prototype, 'mediaId', {
    get() { return this.readyState ? '_movie' : ''; },
  }));
  await page.route('**/api/config', async route => {
    const config = await (await route.fetch()).json();
    await route.fulfill({ json: { ...config, webosVideoFit: true } });
  });
  const windows = [];
  const media = webosMedia.create({ supported: true, call: async (method, payload) => {
    if (method === 'getPipelineState') return { data: {
      args: ['stream', { option: { appId: 'org.torrenter.watcher' } }],
      videoInfo: { width: 3840, height: 2160 },
    } };
    expect(method).toBe('setDisplayWindow');
    windows.push(payload);
    return { returnValue: true };
  } });
  await page.route('**/api/video-fit', async route => {
    await route.fulfill({ json: await media.setFit(route.request().postDataJSON()) });
  });
  const video = await openPlayer(page);
  await video.dispatchEvent('waiting');
  await page.keyboard.press('ArrowUp');
  const controls = await page.locator('#player-controls').boundingBox();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(page.locator('#player-fit')).toContainText('Увеличить на 33%');
  await expect.poll(() => windows.at(-1)).toEqual({
    mediaId: '_movie',
    source: { x: 476, y: 268, width: 2888, height: 1624 },
    destination: { x: 0, y: 0, width: 1920, height: 1080 },
  });
  await expectCentered(page, 1);
  await page.keyboard.press('Escape');
  await expect(video).toBeFocused();
  expect(await page.locator('#player-controls').boundingBox()).toEqual(controls);
  await expectCentered(page, 1);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect.poll(() => windows.at(-1).source).toEqual({ x: 0, y: 0, width: 3840, height: 2160 });
  await expect(video).toHaveCSS('object-fit', 'contain');
  await expect(video).toHaveJSProperty('paused', false);
});

test('remote zoom stays centered after focus changes, episode selection and resizing', async ({ page }) => {
  const video = await openPlayer(page);
  const button = page.locator('#player-fit');
  const controls = page.locator('#player-controls');
  await page.keyboard.press('ArrowUp');
  await expect(button).toBeFocused();
  const originalControls = await controls.boundingBox();
  await expectCentered(page, 1);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
  await expect(button).toContainText('Увеличить на 33%');
  await expectCentered(page, 1.33);
  await expect(video).toHaveJSProperty('paused', false);
  await page.keyboard.press('Escape');
  await expect(video).toBeFocused();
  // TV browsers can scroll an overflow:hidden player when focusing the oversized video.
  await video.evaluate(v => v.scrollIntoView({ block: 'end', inline: 'end' }));
  const overflow = await page.locator('#player').evaluate(p => {
    p.scrollLeft = p.scrollTop = 500;
    return [p.scrollWidth - p.clientWidth, p.scrollHeight - p.clientHeight];
  });
  expect(overflow).toEqual([0, 0]);
  await expectCentered(page, 1.33);
  expect(await controls.boundingBox()).toEqual(originalControls);

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.episode-card').first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('#playing-title')).toHaveText('2 серия');
  await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(.1);
  await expectCentered(page, 1.33);
  await page.setViewportSize({ width: 721, height: 1281 });
  await expectCentered(page, 1.33);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectCentered(page, 1.33);
  await page.keyboard.press('Enter');
  await expect(video).toHaveJSProperty('paused', true);
  await page.keyboard.press('ArrowUp');
  await button.click();
  await expect(button).toContainText('Исходные пропорции');
  await expectCentered(page, 1);
  await expect(video).toHaveJSProperty('paused', true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await expect(video).toHaveJSProperty('paused', false);
});

async function markerBounds(page) {
  const png = await page.screenshot({ scale: 'css' });
  return page.evaluate(async data => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    function bounds(x, y, width, height) {
      const { data } = ctx.getImageData(x, y, width, height);
      const green = data.filter((value, index) => index % 4 === 1);
      return [green.findIndex(g => g > 180), green.findLastIndex(g => g > 180) + 1];
    }
    return [...bounds(0, img.height / 2, img.width, 1), ...bounds(img.width / 2, 0, 1, img.height)];
  }, png.toString('base64'));
}

test('all image modes center 16:9, 4:3, ultrawide and portrait frames', async ({ page }) => {
  const video = await openPlayer(page);
  const button = page.locator('#player-fit');
  await page.setViewportSize({ width: 1280, height: 720 });

  // The green rectangle measures the actual picture independently of the video element.
  for (const [width, height] of [[640, 360], [480, 360], [840, 360], [360, 640]]) {
    await video.evaluate(async (v, [w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      v.srcObject?.getTracks().forEach(track => track.stop());
      v.srcObject = canvas.captureStream();
      const rendered = new Promise(resolve => v.requestVideoFrameCallback(resolve));
      ctx.fillStyle = 'red';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'lime';
      ctx.fillRect(w * .4, h * .4, w * .2, h * .2);
      await v.play();
      await rendered;
    }, [width, height]);

    const fit = Math.min(1280 / width, 720 / height);
    const cover = Math.max(1280 / width, 720 / height);
    for (const [mode, x, y] of [
      ['cover', cover, cover],
      ['stretch', 1280 / width, 720 / height],
      ['zoom', fit * 1.33, fit * 1.33],
      ['original', fit, fit],
    ]) {
      await page.keyboard.press('ArrowUp');
      await button.click();
      await page.keyboard.press('Escape');
      await video.dispatchEvent('click');
      await expect(page.locator('#player-controls')).toBeHidden();
      const [left, right, top, bottom] = await markerBounds(page);
      const label = mode + ' ' + width + '×' + height;
      expect(Math.abs((left + right) / 2 - 640), label).toBeLessThan(2);
      expect(Math.abs((top + bottom) / 2 - 360), label).toBeLessThan(2);
      expect(Math.abs(right - left - width * .2 * x), label).toBeLessThan(4);
      expect(Math.abs(bottom - top - height * .2 * y), label).toBeLessThan(4);
    }
  }
});
