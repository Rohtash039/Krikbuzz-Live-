// The product's name and colours. To rename it, change this file, run `npm run icons` and
// rebuild: pages, manifest, offline worker, icons, share images, emails, alerts and the demo's
// stored name all follow. (Internal names, like the Redis channel and database, stay.)
export const BRAND = {
  name: 'Krikbuzz',
  nameHi: 'क्रिकबज़',
  description: 'Live cricket match centre with ball-by-ball updates, predictions, chat and AI answers',
  colors: {
    accent: '#c3f53c', // buttons, highlights, the ball in the logo
    accentHover: '#d4ff5c',
    onAccent: '#0a0d14', // text and seams on the accent
    background: '#080a11',
  },
};

export const SITE_NAME = `${BRAND.name} Live`;
/** The name as it can appear in a file name. */
export const SLUG = BRAND.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
/** The demo's league. */
export const COMPETITION = `${BRAND.name} Premier T20`;
