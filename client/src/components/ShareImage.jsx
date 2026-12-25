// A picture of the scorecard, drawn in the browser on a canvas: nothing is sent anywhere.
import { useEffect, useRef, useState } from 'react';
import { Download, ImageIcon, Share2 } from 'lucide-react';
import { team } from '../lib/teams.js';
import { t } from '../i18n/index.js';
import { resultText } from '../i18n/cricket.js';
import { Dialog } from './Dialog.jsx';
import { BRAND, SITE_NAME, SLUG } from '../../../shared/brand.js';

const WIDTH = 1080;
const INNINGS = 358; // height of one innings block
const FONT = "'Inter Variable', system-ui, sans-serif";

function drawScorecard(canvas, state) {
  const ctx = canvas.getContext('2d');
  // As tall as what there is to show.
  const height = 290 + INNINGS * Math.min(2, state.innings.length) + (state.result ? 60 : 0);
  canvas.width = WIDTH;
  canvas.height = height;
  ctx.fillStyle = BRAND.colors.background;
  ctx.fillRect(0, 0, WIDTH, height);
  /** @type {(value: any, x: number, y: number, options?: any) => void} */
  const text = (value, x, y, { size = 34, weight = 500, colour = '#f3f5fa', align = 'left', max = undefined } = {}) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, max);
  };

  text(BRAND.name.toLowerCase(), 60, 90, { size: 48, weight: 800, colour: BRAND.colors.accent });
  let y = 170;
  for (const inn of state.innings.slice(0, 2)) {
    ctx.fillStyle = team(inn.battingTeam).color;
    ctx.fillRect(60, y - 44, 12, 100);
    text(inn.battingTeam, 96, y, { size: 44, weight: 700, max: 560 });
    text(t('hero.ov', { overs: inn.overs }), 96, y + 44, { size: 28, colour: '#9aa4ba' });
    text(`${inn.runs}/${inn.wickets}`, WIDTH - 60, y + 34, { size: 92, weight: 800, align: 'right' });
    y += 120;
    const batters = Object.values(inn.batters).sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, 3);
    const bowlers = Object.values(inn.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3);
    batters.forEach((b, i) => {
      text(b.name, 96, y + i * 46, { size: 30, max: 300 });
      text(`${b.runs}${b.out ? '' : '*'} (${b.balls})`, 540, y + i * 46, { size: 30, weight: 700, align: 'right' });
    });
    bowlers.forEach((b, i) => {
      text(b.name, 590, y + i * 46, { size: 30, max: 300 });
      text(`${b.wickets}-${b.runs}`, WIDTH - 60, y + i * 46, { size: 30, weight: 700, align: 'right' });
    });
    y += 3 * 46 + 100;
  }
  const result = resultText(state);
  if (result) text(result, WIDTH / 2, y + 10, { size: 40, weight: 800, colour: BRAND.colors.accent, align: 'center', max: WIDTH - 120 });
  text(location.host, WIDTH / 2, height - 50, { size: 26, colour: '#9aa4ba', align: 'center' });
}

export function ShareImage({ state, notify }) {
  const [open, setOpen] = useState(false);
  const canvas = useRef(null);
  const summary = state.innings.slice(0, 2).map((i) => `${i.battingTeam} ${i.runs}/${i.wickets}`).join(', ');

  useEffect(() => {
    if (open) document.fonts.ready.then(() => canvas.current && drawScorecard(canvas.current, state));
  }, [open, state]);

  const picture = () => new Promise((resolve) => canvas.current.toBlob(
    (blob) => resolve(new File([blob], `${SLUG}-scorecard.png`, { type: 'image/png' })), 'image/png'));

  async function download() {
    const file = await picture();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }
  async function share() {
    try {
      const file = await picture();
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: SITE_NAME });
      else await download();
    } catch (e) {
      if (e.name !== 'AbortError') notify(t('card.shareFailed'), 'bad');
    }
  }

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <ImageIcon size={15} aria-hidden="true" /> {t('image.button')}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} labelledBy="image-title">
        <h2 id="image-title">{t('image.title')}</h2>
        <canvas ref={canvas} className="scoreimage" role="img" aria-label={t('image.alt', { summary })} />
        <button type="button" className="btn btn-primary wide" onClick={share}><Share2 size={16} aria-hidden="true" /> {t('image.share')}</button>
        <button type="button" className="btn wide" onClick={download}><Download size={16} aria-hidden="true" /> {t('image.download')}</button>
      </Dialog>
    </>
  );
}
