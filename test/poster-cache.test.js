'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { create } = require('../server/poster-cache');

const MiB = 1024 * 1024, day = 86400000;
const image = (text, type = 'image/jpeg') => ({ type, data: Buffer.from(text) });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'volkino-posters-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const directory = path.join(root, 'posters');
  let at = Date.now();
  const now = () => at;
  return {
    root, directory, now, advance(ms) { at += ms; },
    restart: () => create({directory, now}),
    files: () => fs.readdirSync(directory).map(name => path.join(directory, name)),
  };
}

function diskFailure(t, f, method, code) {
  // The Node 8 adapter captures promisified fs methods when the module loads.
  const mod = require.resolve('../server/poster-cache'), previous = require.cache[mod];
  const failed = t.mock.method(fs, method, (...args) =>
    args[args.length - 1](Object.assign(new Error(code), {code})));
  try {
    delete require.cache[mod];
    return require(mod).create({directory:f.directory, now:f.now});
  } finally {
    require.cache[mod] = previous;
    failed.mock.restore();
  }
}

test('poster data and freshness survive restarts without writing URLs or session data', async t => {
  const f = fixture(t), cache = f.restart();
  const key = 'tmdb:/t/p/w200/public-name.jpg', secret = 'filmix:session:7';
  const value = image('cover', 'image/png'), at = f.now();
  await cache.put(secret, image('private artwork'));
  await cache.put('imdb:tt321', image('private override'), true);
  await cache.put('unknown:1', image('not on the allowlist'));
  assert.equal(fs.existsSync(f.directory), false);
  await cache.put(key, {...value, url:'private-url', token:'secret-token'});
  const [file] = f.files();
  assert.equal(f.files().length, 1);
  assert.match(path.basename(file), /^[0-9a-f]{64}\.poster$/);
  assert.equal(fs.statSync(f.directory).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /private|public-name|secret|filmix/);
  assert.equal((await cache.get(secret)).data.toString(), 'private artwork');
  cache.clearPrivate();
  for (const id of [secret, 'unknown:1', 'imdb:tt321']) assert.equal(await cache.get(id), null);
  assert.deepEqual(await cache.get(key), {...value, at});
  f.advance(29 * day);
  const restored = f.restart();
  assert.deepEqual(await restored.get(key), {...value, at});
  f.advance(day);
  assert.equal(await restored.get(key), null);
  assert.equal(await cache.get(key), null);
  assert.deepEqual(f.files(), []);
});

test('the in-memory LRU bounds bytes and entry count, including replacements', async () => {
  const cache = create(), large = {data:Buffer.alloc(2 * MiB), type:'image/webp'};
  for (const key of ['filmix:1', 'filmix:2', 'filmix:3', 'filmix:3']) await cache.put(key, large, true);
  assert.ok(await cache.get('filmix:1'));
  await cache.put('filmix:4', large, true);
  assert.equal(await cache.get('filmix:2'), null);
  assert.ok(await cache.get('filmix:1'));
  cache.clearPrivate();
  for (let i = 0; i < 257; i++) await cache.put('imdb:tt' + i, image('small'));
  assert.equal(await cache.get('imdb:tt0'), null);
  assert.ok(await cache.get('imdb:tt1'));
});

test('a corrupt, truncated, oversized or misfiled poster is a cache miss', async t => {
  const f = fixture(t), cache = f.restart();
  const files = [];
  for (const key of ['tmdb:1', 'imdb:tt2', 'yts:3', 'tmdb:4', 'tmdb:5']) {
    await cache.put(key, image(key));
    files.push(f.files().find(file => !files.includes(file)));
  }
  const changed = fs.readFileSync(files[0]);
  changed[changed.length - 1] ^= 1;
  fs.writeFileSync(files[0], changed);
  fs.truncateSync(files[1], 10);
  fs.truncateSync(files[2], 2 * MiB);
  fs.copyFileSync(files[4], files[3]);
  const restored = f.restart();
  for (const key of ['tmdb:1', 'imdb:tt2', 'yts:3', 'tmdb:4']) assert.equal(await restored.get(key), null);
  assert.equal((await restored.get('tmdb:5')).data.toString(), 'tmdb:5');
  assert.deepEqual(f.files(), [files[4]]);
});

test('poster cache ignores linked directories and files, including links swapped in after indexing', async t => {
  const f = fixture(t), other = path.join(f.root, 'other'), key = 'imdb:tt7';
  await create({directory:other, now:f.now}).put(key, image('elsewhere'));
  const name = fs.readdirSync(other)[0], target = path.join(other, name);
  const original = fs.readFileSync(target);
  fs.symlinkSync(other, f.directory, 'dir');
  const cache = f.restart();
  assert.equal(await cache.get(key), null);
  await cache.put(key, image('local'));
  assert.equal((await cache.get(key)).data.toString(), 'local');
  assert.deepEqual(fs.readFileSync(target), original);
  fs.unlinkSync(f.directory);
  await f.restart().put(key, image('safe'));
  const local = path.join(f.directory, name), indexed = f.restart();
  await indexed.get('tmdb:miss');
  fs.unlinkSync(local);
  fs.symlinkSync(target, local);
  assert.equal(await indexed.get(key), null);
  assert.equal(await f.restart().get(key), null);
  fs.unlinkSync(local);
  fs.linkSync(target, local);
  assert.equal(await f.restart().get(key), null);
  assert.deepEqual(fs.readFileSync(target), original);
});

test('a failed atomic replacement preserves the last good disk image and the newer RAM image', async t => {
  const f = fixture(t), key = 'tmdb:1';
  await f.restart().put(key, image('previous'));
  const cache = diskFailure(t, f, 'rename', 'ENOSPC');
  await cache.put(key, image('new'));
  assert.equal((await cache.get(key)).data.toString(), 'new');
  assert.equal((await f.restart().get(key)).data.toString(), 'previous');
  assert.equal(f.files().length, 1);
});

test('a failed cleanup on read-only storage does not disable other cached covers', async t => {
  const f = fixture(t), key = 'imdb:tt7';
  await f.restart().put(key, image('offline'));
  const junk = path.join(f.directory, '0'.repeat(64) + '.poster');
  fs.writeFileSync(junk, 'truncated');
  const cache = diskFailure(t, f, 'unlink', 'EROFS');
  assert.equal((await cache.get(key)).data.toString(), 'offline');
  assert.equal(fs.existsSync(junk), true);
});

test('concurrent refreshes retain the latest valid image and never leave partial files', async t => {
  const f = fixture(t), key = 'yts:title';
  await f.restart().put(key, image('old'));
  const cache = f.restart(), pending = cache.get(key);
  await Promise.all(['first', 'second', 'last'].map(text => cache.put(key, image(text))));
  assert.equal((await pending).data.toString(), 'last');
  await cache.put(key, image('invalid', 'text/html'));
  await cache.put(key, image(''));
  await cache.put(key, {data:Buffer.alloc(MiB + 1), type:'image/jpeg'});
  assert.equal((await cache.get(key)).data.toString(), 'last');
  assert.equal((await f.restart().get(key)).data.toString(), 'last');
  assert.equal(f.files().length, 1);
});

test('disk cache trims old entries by count, bytes and age and cleans up only its own temporary files', async t => {
  const f = fixture(t);
  fs.mkdirSync(f.directory, {mode:0o700});
  function sparse(id, size, age) {
    const file = path.join(f.directory, id.toString(16).padStart(64, '0') + '.poster');
    fs.writeFileSync(file, '');
    fs.truncateSync(file, size);
    const date = new Date(f.now() - age);
    fs.utimesSync(file, date, date);
    return file;
  }
  const expired = sparse(999, 64, 31 * day), oldest = sparse(998, 64, 29 * day);
  fs.writeFileSync(expired + '.tmp-0123456789abcdef', 'interrupted');
  const unrelated = path.join(f.directory, 'other.tmp');
  fs.writeFileSync(unrelated, 'keep');
  for (let i = 0; i < 511; i++) sparse(i, 64, day);
  await f.restart().put('tmdb:1', image('current'));
  assert.equal(fs.existsSync(oldest), false);
  assert.equal(fs.existsSync(expired), false);
  assert.equal(fs.existsSync(unrelated), true);
  assert.equal(f.files().length, 513);
  for (let i = 0; i < 24; i++) sparse(i, MiB, 2 * day);
  assert.equal((await f.restart().get('tmdb:1')).data.toString(), 'current');
  assert.ok(f.files().reduce((sum, file) => sum + fs.statSync(file).size, 0) <= 24 * MiB);
});
