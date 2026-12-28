'use strict';

// Check the encoded container before an untrusted image reaches the TV decoder.
// Never inflate pixels in the helper. A tiny file can describe a very large frame.
function dimensions(width, height) {
  return width >= 32 && height >= 32 && width <= 3072 && height <= 3072 && width * height <= 4 * 1024 * 1024;
}

function jpeg(data) {
  if (data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return false;
  var frame = false, pos = 2;
  while (pos + 4 < data.length && data[pos++] === 0xff) {
    while (data[pos] === 0xff) pos++;
    var marker = data[pos++];
    if (pos + 2 > data.length) return false;
    var size = data.readUInt16BE(pos);
    if (size < 2 || pos + size >= data.length - 2) return false;
    // Baseline, extended sequential or progressive JPEG. Require a scan after the frame.
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (frame || size < 11 || data[pos + 2] !== 8 ||
          !dimensions(data.readUInt16BE(pos + 5), data.readUInt16BE(pos + 3))) return false;
      frame = true;
    }
    if (marker === 0xda) return frame && size >= 8;
    pos += size;
  }
  return false;
}

function png(data) {
  if (data.toString('hex', 0, 8) !== '89504e470d0a1a0a' || data.readUInt32BE(8) !== 13 ||
      data.toString('latin1', 12, 16) !== 'IHDR' || !dimensions(data.readUInt32BE(16), data.readUInt32BE(20))) return false;
  var hasPixels = false;
  for (var pos = 33; pos + 12 <= data.length;) {
    var size = data.readUInt32BE(pos), chunk = data.toString('latin1', pos + 4, pos + 8);
    pos += size + 12;
    if (chunk === 'IHDR' || chunk === 'acTL') return false;
    if (chunk === 'IDAT' && size) hasPixels = true;
    if (chunk === 'IEND') return hasPixels && !size && pos === data.length;
  }
  return false;
}

function webp(data) {
  if (data.toString('latin1', 0, 4) !== 'RIFF' || data.readUInt32LE(4) + 8 !== data.length ||
      data.toString('latin1', 8, 12) !== 'WEBP') return false;
  var frame = false, width, height;
  for (var pos = 12; pos < data.length;) {
    if (pos + 8 > data.length) return false;
    var chunk = data.toString('latin1', pos, pos + 4), size = data.readUInt32LE(pos + 4);
    pos += 8;
    if (pos + size + (size % 2) > data.length || chunk === 'ANIM' || chunk === 'ANMF') return false;
    if (chunk === 'VP8X') {
      if (pos !== 20 || size !== 10 || data[pos] & 2) return false;
      width = 1 + data.readUIntLE(pos + 4, 3);
      height = 1 + data.readUIntLE(pos + 7, 3);
      if (!dimensions(width, height)) return false;
    }
    if (chunk === 'VP8 ' || chunk === 'VP8L') {
      if (frame) return false;
      var w, h;
      if (chunk === 'VP8 ') {
        if (size <= 10 || data.toString('hex', pos + 3, pos + 6) !== '9d012a') return false;
        w = data.readUInt16LE(pos + 6) & 0x3fff;
        h = data.readUInt16LE(pos + 8) & 0x3fff;
      } else {
        if (size <= 5 || data[pos] !== 0x2f) return false;
        var bits = data.readUInt32LE(pos + 1);
        w = 1 + (bits & 0x3fff);
        h = 1 + ((bits >>> 14) & 0x3fff);
      }
      if (!dimensions(w, h) || width && (width !== w || height !== h)) return false;
      frame = true;
    }
    pos += size + (size % 2);
  }
  return frame;
}

module.exports = function checkImage(image) {
  var data = image.data;
  if (Buffer.isBuffer(data) && data.length >= 32 && (
      image.type === 'image/jpeg' && jpeg(data) ||
      image.type === 'image/png' && png(data) ||
      image.type === 'image/webp' && webp(data))) return image;
  throw new Error('Некорректный формат постера');
};
