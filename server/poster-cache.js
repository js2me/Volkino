'use strict';
// Node 8.12 on webOS has util.promisify, but no fs.promises.
var fs = require('fs'), path = require('path'), crypto = require('crypto');
var promisify = require('util').promisify;
var open = promisify(fs.open), read = promisify(fs.read), close = promisify(fs.close);
var lstat = promisify(fs.lstat), fstat = promisify(fs.fstat), mkdir = promisify(fs.mkdir);
var readdir = promisify(fs.readdir), writeFile = promisify(fs.writeFile);
var rename = promisify(fs.rename), unlink = promisify(fs.unlink);
var MiB = 1024 * 1024, lifetime = 30 * 24 * 3600000;
var types = ['image/jpeg', 'image/png', 'image/webp'];
var header = 41; // SHA-256 (32 bytes), timestamp in ms (8), MIME index (1).

function filename(key) {
  return crypto.createHash('sha256').update(key).digest('hex') + '.poster';
}
function checksum(name, record) {
  return crypto.createHash('sha256').update(name).update(record.slice(32)).digest();
}
function encode(name, image) {
  var record = Buffer.allocUnsafe(header + image.data.length);
  record.writeDoubleBE(image.at, 32);
  record[40] = types.indexOf(image.type);
  image.data.copy(record, header);
  checksum(name, record).copy(record);
  return record;
}
function validFile(stat) {
  return stat.isFile() && stat.nlink === 1 && stat.size > header && stat.size <= header + MiB;
}
function retained(image, now) {
  return image && image.at <= now && now - image.at < lifetime;
}
async function decode(file, name) {
  // Check the opened descriptor and bound the allocation even if the file changed after indexing.
  var fd = await open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    var stat = await fstat(fd);
    if (!validFile(stat)) return null;
    var record = Buffer.allocUnsafe(stat.size), offset = 0;
    while (offset < record.length) {
      var part = await read(fd, record, offset, record.length - offset, offset);
      if (!part.bytesRead) return null;
      offset += part.bytesRead;
    }
    if (!record.slice(0, 32).equals(checksum(name, record))) return null;
    var type = types[record[40]], at = record.readDoubleBE(32);
    if (!type || !Number.isSafeInteger(at) || at < 0) return null;
    return {data:record.slice(header), type:type, at:at};
  } finally {
    await close(fd);
  }
}

function diskCache(directory, now) {
  var files = new Map(), used = 0, indexed = false, tail = Promise.resolve();
  function note(name, size, at) {
    if (files.has(name)) used -= files.get(name).size;
    files.set(name, {size:size, at:at});
    used += size;
  }
  async function remove(name) {
    try { await unlink(path.join(directory, name)); }
    catch (e) { if (e.code !== 'ENOENT') return false; }
    if (files.has(name)) used -= files.get(name).size;
    files.delete(name);
    return true;
  }
  function overBudget() { return used > 24 * MiB || files.size > 512; }
  async function trim() {
    var oldest = Array.from(files.keys()).sort(function (a, b) {
      return files.get(a).at - files.get(b).at;
    });
    var cutoff = now() - lifetime;
    for (var name of oldest) {
      if (!overBudget() && files.get(name).at > cutoff) break;
      if (!await remove(name)) break;
    }
  }
  async function prepare() {
    var dir;
    try { dir = await lstat(directory); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      await mkdir(directory, 0o700);
      files.clear();
      used = 0;
      indexed = true;
      return true;
    }
    if (!dir.isDirectory() || (dir.mode & 0o077) || (process.getuid && dir.uid !== process.getuid())) return false;
    if (indexed) return true;
    // Index just sizes and ages once. Never preload all the images into the TV's heap.
    for (var name of await readdir(directory)) {
      if (!/^[a-f0-9]{64}\.poster(\.tmp-[a-f0-9]{16})?$/.test(name)) continue;
      var stat = await lstat(path.join(directory, name)).catch(function () { return null; });
      if (!stat || !stat.isFile() || stat.nlink !== 1) continue;
      if (!validFile(stat) || name.indexOf('.tmp-') >= 0) await remove(name);
      else note(name, stat.size, stat.mtimeMs);
    }
    await trim();
    indexed = true;
    return true;
  }
  // Serialize filesystem operations to bound I/O and avoid read/replace/evict races.
  // Missing, full or read-only storage must never prevent an in-memory response.
  function run(operation) {
    var task = tail.then(async function () {
      return await prepare() ? operation() : null;
    }).catch(function () { return null; });
    tail = task.then(function () {});
    return task;
  }
  function get(key) {
    return run(async function () {
      var name = filename(key);
      if (!files.has(name)) return null;
      var image = await decode(path.join(directory, name), name);
      if (retained(image, now())) return image;
      await remove(name);
      return null;
    });
  }
  function put(key, image) {
    return run(async function () {
      // Eviction can fail on read-only media. Still serve hits, but never keep adding files.
      if (overBudget()) await trim();
      if (overBudget()) return;
      var name = filename(key), file = path.join(directory, name);
      var temporary = file + '.tmp-' + crypto.randomBytes(8).toString('hex');
      var record = encode(name, image);
      try {
        await writeFile(temporary, record, {mode:0o600, flag:'wx'});
        await rename(temporary, file);
      } catch (e) {
        if (e.code !== 'EEXIST') await unlink(temporary).catch(function () {});
        return;
      }
      note(name, record.length, image.at);
      await trim();
    });
  }
  return {get:get, put:put};
}

function create(options) {
  options = options || {};
  var now = options.now || Date.now, memory = new Map(), used = 0;
  var disk = options.directory && diskCache(path.resolve(options.directory), now);
  function isPublic(key) { return typeof key === 'string' && /^(tmdb|imdb|yts):/.test(key); }
  function remove(key) {
    if (memory.has(key)) used -= memory.get(key).image.data.length;
    memory.delete(key);
  }
  function remember(key, image, privateImage) {
    remove(key);
    memory.set(key, {image:image, private:privateImage});
    used += image.data.length;
    while (used > 6 * MiB || memory.size > 256) remove(memory.keys().next().value);
  }
  async function get(key) {
    var item = memory.get(key);
    if (item && retained(item.image, now())) {
      memory.delete(key);
      memory.set(key, item);
      return item.image;
    }
    if (item) remove(key);
    if (!disk || !isPublic(key)) return null;
    var image = await disk.get(key);
    // A concurrent refresh may have installed a newer copy while the read was pending.
    if (memory.has(key)) return memory.get(key).image;
    if (image) remember(key, image, false);
    return image;
  }
  async function put(key, value, memoryOnly) {
    var privateImage = !!memoryOnly || !isPublic(key);
    if (!value || types.indexOf(value.type) < 0 || !Buffer.isBuffer(value.data) ||
        !value.data.length || value.data.length > (privateImage ? 2 : 1) * MiB) return;
    var image = {data:value.data, type:value.type, at:now()};
    remember(key, image, privateImage);
    if (disk && !privateImage) await disk.put(key, image);
  }
  function clearPrivate() {
    memory.forEach(function (item, key) { if (item.private) remove(key); });
  }
  return {get:get, put:put, clearPrivate:clearPrivate};
}

module.exports = {create:create};
