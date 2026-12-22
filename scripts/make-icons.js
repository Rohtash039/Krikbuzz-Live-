// Draws the app icon (a cricket ball) as PNGs, with no image libraries.
import fs from 'node:fs';
import zlib from 'node:zlib';

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

function png(size) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  const mid = size / 2;
  const radius = size * 0.34;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - mid, y - mid);
      let colour = [11, 61, 46];
      if (d < radius) {
        const seam = Math.abs(x - y) / Math.SQRT2;
        colour = seam < size * 0.012 || Math.abs(seam - size * 0.04) < size * 0.008 ? [250, 240, 220] : [196, 30, 58];
      }
      raw.set(colour, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) fs.writeFileSync(new URL(`../client/public/icon-${size}.png`, import.meta.url), png(size));
