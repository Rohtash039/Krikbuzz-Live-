// Puts the brand (shared/brand.js) into the build: the page, the manifest, the offline worker
// and the colour variables. The colours go into the stylesheet, because the content security
// policy allows no inline style.
import fs from 'node:fs';

const CSS = 'virtual:brand.css';

/** @param {{ BRAND: any, SITE_NAME: string, SLUG: string }} brand */
export function brandPlugin({ BRAND, SITE_NAME, SLUG }) {
  const { accent, accentHover, onAccent, background } = BRAND.colors;
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const manifest = JSON.stringify({
    name: SITE_NAME,
    short_name: BRAND.name,
    start_url: '/',
    display: 'standalone',
    background_color: background,
    theme_color: background,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }, null, 2);
  let outDir;
  return {
    name: 'brand',
    configResolved(config) { outDir = config.build.outDir; },
    resolveId: (id) => (id === CSS ? `\0${CSS}` : undefined),
    load: (id) => (id === `\0${CSS}`
      ? `:root { --accent: ${accent}; --accent-hover: ${accentHover}; --on-accent: ${onAccent}; --bg: ${background}; }`
      : undefined),
    transformIndexHtml: (html) => html
      .replaceAll('__SITE_NAME__', () => escape(SITE_NAME))
      .replaceAll('__DESCRIPTION__', () => escape(BRAND.description))
      .replaceAll('__BACKGROUND__', () => background),
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res) => {
        res.setHeader('content-type', 'application/manifest+json');
        res.end(manifest);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest });
    },
    // Runs after the public folder has been copied.
    writeBundle() {
      const worker = `${outDir}/sw.js`;
      if (fs.existsSync(worker)) fs.writeFileSync(worker, fs.readFileSync(worker, 'utf8').replaceAll('__SLUG__', () => SLUG));
    },
  };
}
