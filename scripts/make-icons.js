// Draws the app icon (a cricket ball) and the link preview image as PNGs, in the brand's colours,
// with no image libraries. Run after changing shared/brand.js: npm run icons
import fs from 'node:fs';
import zlib from 'node:zlib';
import { BRAND } from '../shared/brand.js';

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const [BACKGROUND, BALL, SEAM] = [BRAND.colors.background, BRAND.colors.accent, BRAND.colors.onAccent].map(rgb);

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

/** A ball in the middle of the background; `size` sets how big. */
function png(width, height = width, size = width) {
  const raw = Buffer.alloc(height * (width * 3 + 1));
  const radius = size * 0.34;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [dx, dy] = [x - width / 2, y - height / 2];
      let colour = BACKGROUND;
      if (Math.hypot(dx, dy) < radius) {
        const seam = Math.abs(dx - dy) / Math.SQRT2;
        colour = seam < size * 0.02 || Math.abs(seam - size * 0.07) < size * 0.008 ? SEAM : BALL;
      }
      raw.set(colour, y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [192, 512]) fs.writeFileSync(new URL(`../client/public/icon-${size}.png`, import.meta.url), png(size));
fs.writeFileSync(new URL('../client/public/social.png', import.meta.url), png(1200, 630, 630));
