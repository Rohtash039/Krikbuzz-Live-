import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brandPlugin } from './brand-plugin.js';
import { compressPlugin } from './compress-plugin.js';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
// Only the brand test points this elsewhere, to prove that renaming reaches everything.
const brandFile = process.env.BRAND_FILE ? resolve(process.env.BRAND_FILE) : resolve(root, '../shared/brand.js');
const brand = await import(pathToFileURL(brandFile).href);
const outDir = process.env.CLIENT_DIST ? resolve(process.env.CLIENT_DIST) : `${root}dist`;

/** Gives the service worker the exact build files to cache, so the app works offline after one visit. */
const precache = () => ({
  name: 'precache',
  closeBundle() {
    const assets = fs.readdirSync(`${outDir}/assets`)
      .filter((f) => (!f.endsWith('.woff2') || f.startsWith('inter-latin-')) && !/\.(br|gz)$/.test(f))
      .filter((f) => !/^(AdminPage|ScorePage|ModeratePage)-/.test(f)) // only staff open these
      .map((f) => `/assets/${f}`);
    const file = `${outDir}/sw.js`;
    const version = createHash('sha1').update(assets.join()).digest('hex').slice(0, 8);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8')
      .replace('/* __PRECACHE__ */', assets.map((a) => JSON.stringify(a)).join(', '))
      .replace('__VERSION__', version));
  },
});

export default defineConfig({
  root,
  plugins: [react(), brandPlugin(brand), precache(), compressPlugin()],
  resolve: {
    alias: process.env.BRAND_FILE ? [{ find: /^.*shared\/brand\.js$/, replacement: brandFile }] : [],
  },
  server: {
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: false },
      '/ws': { target: 'ws://localhost:3000', ws: true },
    },
  },
  build: { outDir, emptyOutDir: true },
});
