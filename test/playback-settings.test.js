'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot, files } = require('./helpers/models');
const { savedRate } = require('../work/test-models/src/app/player/playback-settings');

test('speed survives source resets and remembers a return to normal', t => {
  const h = boot(t);
  h.play();
  h.player.chooseRate(1.5);
  assert.equal(h.video.playbackRate, 1.5);
  assert.equal(savedRate(), 1.5);
  assert.equal(h.video.currentTime, 100);
  assert.equal(h.video.paused, false);
  h.player.selectEpisode(files[1]);
  h.advance(100);
  h.video.playbackRate = 1;
  h.ready(0, 'loadedmetadata');
  assert.equal(h.video.playbackRate, 1.5);
  h.video.pause();
  h.player.chooseRate(1);
  assert.equal(h.video.paused, true);
  assert.equal(h.video.playbackRate, 1);
  assert.equal(savedRate(), 1);
});

test('bad preferences and rejected speed changes leave the video usable', t => {
  const h = boot(t);
  h.stored['tw-playback-rate'] = '20';
  assert.equal(savedRate(), 1);
  h.play();
  h.player.chooseRate(1.25);
  Object.defineProperty(h.video, 'playbackRate', {
    get: () => 1.25,
    set() { throw Error('unsupported'); },
  });
  h.player.chooseRate(2);
  assert.equal(h.player.rate, 1.25);
  assert.equal(savedRate(), 1.25);
  assert.equal(h.video.paused, false);
  assert.match(h.app.toastText, /не поддерживает/);
});

test('blocked storage still allows changing speed for the session', t => {
  const h = boot(t);
  const unavailable = () => { throw Error('blocked'); };
  globalThis.localStorage.getItem = unavailable;
  globalThis.localStorage.setItem = unavailable;
  assert.equal(savedRate(), 1);
  h.play();
  h.player.chooseRate(.75);
  h.video.playbackRate = 1;
  h.video.emit('loadedmetadata');
  assert.equal(h.video.playbackRate, .75);
});

test('sleep keeps a real-time deadline while changing speed and episodes, then pauses once', t => {
  const h = boot(t);
  h.play();
  h.player.sleepTimer.set(5);
  h.player.chooseRate(2);
  h.advance(120000);
  assert.equal(h.player.overlay, false);
  assert.equal(h.player.sleepTimer.remaining, 180);
  h.player.selectEpisode(files[1]);
  h.advance(100);
  h.ready(245);
  h.advance(179899);
  assert.equal(h.video.paused, false);
  h.advance(1);
  assert.equal(h.player.sleepTimer.minutes, 0);
  assert.equal(h.player.sleepTimer.remaining, 0);
  assert.equal(h.video.paused, true);
  assert.equal(h.player.overlay, true);
  assert.match(h.player.status, /таймеру сна/);
  assert.equal(h.app.history()[0].fileId, 2);
  assert.equal(h.app.history()[0].position, 245);
  h.key(13);
  h.advance(300000);
  assert.equal(h.video.paused, false);
});

test('a sleep deadline can be replaced or cancelled and never leaks after exit', t => {
  const h = boot(t);
  h.play();
  h.player.sleepTimer.set(5);
  h.advance(10000);
  h.player.sleepTimer.set(15);
  h.advance(300000);
  assert.equal(h.video.paused, false);
  assert.equal(h.player.sleepTimer.remaining, 600);
  h.player.sleepTimer.set(0);
  h.advance(600000);
  assert.equal(h.video.paused, false);
  h.player.sleepTimer.set(5);
  h.player.stop();
  h.play();
  h.advance(300000);
  assert.equal(h.player.sleepTimer.remaining, 0);
  assert.equal(h.video.paused, false);
});

test('a seek finishing after the sleep deadline does not resume playback', t => {
  const h = boot(t);
  h.play();
  h.player.sleepTimer.set(5);
  h.advance(299900);
  h.player.seek(30);
  h.advance(250);
  h.video.emit('seeked');
  assert.equal(h.video.currentTime, 130);
  assert.equal(h.video.paused, true);
});

test('sleep never toggles an already paused video back on', t => {
  const h = boot(t);
  h.play();
  h.player.sleepTimer.set(5);
  h.player.toggle();
  h.advance(300000);
  assert.equal(h.video.paused, true);
  assert.equal(h.player.sleepTimer.minutes, 0);
  assert.match(h.player.status, /таймеру сна/);
});

test('sleep during a pending episode load stops its delayed autoplay', t => {
  const h = boot(t);
  h.play();
  h.player.sleepTimer.set(5);
  h.advance(299950);
  h.player.selectEpisode(files[1]);
  h.advance(100);
  assert.equal(h.video.paused, true);
  assert.match(h.video.src, /index=2/);
  h.video.emit('canplay');
  assert.match(h.player.status, /таймеру сна/);
  h.player.toggle();
  assert.equal(h.video.paused, false);
});

test('Android carries the monotonic sleep deadline only into the requested episode', t => {
  const calls = [];
  const h = boot(t, [], { play(...args) { calls.push(args); } });
  h.player.play(files[0]);
  h.advance(100);
  const result = { closed: true, position: 20, duration: 300, sleepUntil: 4500000 };
  h.player.nativePlayback({ ...result, token: calls[0][4], nextFileId: 2 });
  h.advance(100);
  assert.equal(calls[1][7], result.sleepUntil);
  h.player.nativePlayback({ ...result, token: calls[1][4] });
  h.player.play(files[2]);
  h.advance(100);
  assert.equal(calls[2][7], 0);
});
