'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const media = require('../server/webos-media');

const fit = {mediaId:'_movie', mode:'zoom', width:1920, height:1080, videoWidth:3840, videoHeight:2160};
const screen = {x:0, y:0, width:1920, height:1080};

function fixture(state = {}, appId = 'org.torrenter.watcher') {
  const calls = [];
  const api = media.create({supported:true, call:async (method, payload) => {
    calls.push({method, payload});
    if (method === 'getPipelineState')
      return {data:JSON.stringify({args:['stream', {option:{appId}}], ...state})};
    assert.equal(method, 'setDisplayWindow');
    return {returnValue:true};
  }});
  return {api, calls};
}

test('LG zoom crops both sides of a 4K frame inside a full HD video surface', async () => {
  const {api, calls} = fixture({videoInfo:{width:3840, height:2160}});
  // A TV may expose only the logical display size to the browser.
  await api.setFit({...fit, videoWidth:1920, videoHeight:1080});
  assert.deepEqual(calls, [
    {method:'getPipelineState', payload:{mediaId:'_movie'}},
    {method:'setDisplayWindow', payload:{
      mediaId:'_movie', source:{x:476, y:268, width:2888, height:1624}, destination:screen
    }}
  ]);
  await api.setFit({...fit, mode:'original'});
  assert.deepEqual(calls.at(-1).payload, {
    mediaId:'_movie', source:{x:0, y:0, width:3840, height:2160}, destination:screen
  });
});

test('LG preserves the centre and scale of 4:3, ultrawide, portrait and odd-sized frames', async () => {
  const {api, calls} = fixture();
  function checkRect(rect, w, h) {
    assert.ok(rect.x >= 0 && rect.y >= 0 && rect.width > 0 && rect.height > 0);
    assert.equal(2 * rect.x + rect.width, w);
    assert.equal(2 * rect.y + rect.height, h);
  }
  for (const [w, h] of [[1440,1080], [3840,1600], [1080,1920], [1281,721]]) {
    const contain = Math.min(1920/w, 1080/h);
    const cover = Math.max(1920/w, 1080/h);
    for (const [mode, x, y] of [
      ['cover', cover, cover], ['stretch', 1920/w, 1080/h],
      ['zoom', contain * 1.33, contain * 1.33], ['original', contain, contain]
    ]) {
      await api.setFit({...fit, mode, videoWidth:w, videoHeight:h});
      const {source, destination} = calls.at(-1).payload;
      checkRect(source, w, h);
      checkRect(destination, 1920, 1080);
      if (mode === 'cover' || mode === 'stretch') assert.deepEqual(destination, screen);
      if (mode === 'original' || mode === 'stretch')
        assert.deepEqual(source, {x:0, y:0, width:w, height:h});
      assert.ok(Math.abs(destination.width - source.width*x) <= Math.max(1,x));
      assert.ok(Math.abs(destination.height - source.height*y) <= Math.max(1,y));
    }
  }
});

test('LG validates the selection and limits display changes to VolKino playback', async () => {
  const {api, calls} = fixture({}, 'com.webos.app.hdmi');
  for (const override of [{mediaId:'bad id'}, {width:0}, {videoWidth:-1}, {height:Infinity}, {mode:'other'}])
    assert.throws(() => api.setFit({...fit, ...override}), /Некорректный/);
  assert.deepEqual(calls, []);
  await assert.rejects(api.setFit(fit), /не принадлежит/);
  assert.deepEqual(calls.map(c => c.method), ['getPipelineState']);
  assert.throws(() => media.create({supported:false}).setFit(fit), /недоступен/);
});
