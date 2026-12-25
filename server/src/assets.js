// Serves the copies compressed at build time (client/compress-plugin.js). Only files found at
// start are ever read, so no address can reach outside the folder.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
export const ASSET_CACHE = 'public, max-age=31536000, immutable'; // the name changes with the content

export function packedAssets(dist) {
  const folder = join(dist, 'assets');
  const names = new Set(readdirSync(folder));
  return (req, res, next) => {
    const name = req.path.slice(1);
    const type = TYPES[/** @type {keyof typeof TYPES} */ (name.split('.').pop())];
    if (!type || !names.has(name)) return next();
    const encoding = req.acceptsEncodings('br', 'gzip');
    const file = encoding && `${name}.${encoding === 'br' ? 'br' : 'gz'}`;
    if (!file || !names.has(file)) return next();
    res.set({ 'Content-Type': type, 'Content-Encoding': encoding, 'Cache-Control': ASSET_CACHE, Vary: 'Accept-Encoding' });
    res.sendFile(join(folder, file), { cacheControl: false }, (err) => { if (err) next(err); });
  };
}
