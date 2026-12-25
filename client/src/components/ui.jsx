// Small shared pieces: crest, avatar, ball chip, tabs, empty state.
import { useRef } from 'react';
import { team } from '../lib/teams.js';
import { t } from '../i18n/index.js';

export function Crest({ name, size = 44 }) {
  const { color, deep, Icon } = team(name);
  return (
    <span className="crest" style={{ '--team': color, '--team-deep': deep, width: size, height: size }} aria-hidden="true">
      <Icon size={size * 0.5} strokeWidth={2.2} />
    </span>
  );
}

const initials = (name = '?') => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export function Avatar({ name, size = 32, seed = 0 }) {
  const hue = (Number(seed) * 67 + 200) % 360;
  return (
    <span translate="no" className="avatar" style={{ '--hue': hue, width: size, height: size, fontSize: Math.max(12, size * 0.38) }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export const chipTone = (label) =>
  (label === 'W' ? 'w' : label === '6' ? 'six' : label === '4' ? 'four'
    : /wd|nb|b$/.test(label) ? 'extra' : label === '0' ? 'dot' : 'run');

export const Chip = ({ label, small = false }) => (
  <span translate="no" className={`chip chip-${chipTone(label)}${small ? ' chip-sm' : ''}`}>
    {label === '0' ? <><span aria-hidden="true">•</span><span className="sr-only" translate="yes">{t('common.dotBall')}</span></> : label}
  </span>
);

/** Accessible tabs with arrow-key movement. `panel` is the id of the panel they control. */
export function Tabs({ items, value, onChange, label, panel, className = 'tabs' }) {
  const refs = useRef({});
  function onKeyDown(event) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const i = items.findIndex((t) => t.id === value);
    const next = items[(i + step + items.length) % items.length].id;
    onChange(next);
    refs.current[next].focus();
  }
  return (
    <div className={className} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {items.map(({ id, name, Icon }) => (
        <button key={id} ref={(el) => { refs.current[id] = el; }} type="button" role="tab" id={`tab-${id}`}
          aria-selected={value === id} aria-controls={panel} tabIndex={value === id ? 0 : -1} onClick={() => onChange(id)}>
          {Icon && <Icon size={18} aria-hidden="true" />}
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}

export function Empty({ Icon = undefined, title, children = undefined, action = undefined }) {
  return (
    <div className="empty">
      {Icon && <span className="empty-icon"><Icon size={26} aria-hidden="true" /></span>}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Toasts({ toasts }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.message}</div>)}
    </div>
  );
}
