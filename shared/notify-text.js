// The words of a notification, in the subscriber's language.
import en from '../client/src/i18n/en.js';
import hi from '../client/src/i18n/hi.js';

/**
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, any>} [vars]
 */
function say(lang, key, vars = {}) {
  /** @type {any} */
  let text = /** @type {Record<string, any>} */ (lang === 'hi' ? hi : en)[key];
  if (typeof text === 'object') text = text[new Intl.PluralRules(lang).select(vars.count)] ?? text.other;
  return text.replace(/\{(\w+)\}/g, (/** @type {string} */ whole, /** @type {string} */ name) => vars[name] ?? whole);
}

/**
 * @param {string} kind
 * @param {any} facts
 * @param {string} [lang]
 */
export function notificationText(kind, { batter, team, runs, wickets, overs, teams, outcome }, lang = 'en') {
  const score = `${team} ${runs}/${wickets} (${say(lang, 'hero.ov', { overs })})`;
  const versus = teams.join(' vs ');
  if (kind === 'wicket') return { title: `${say(lang, 'hero.wicket')}! ${batter}`, body: score };
  if (kind === 'break') return { title: say(lang, 'notify.break'), body: score };
  if (kind === 'start') return { title: versus, body: say(lang, 'notify.started') };
  return { title: versus, body: say(lang, `result.${outcome.key}`, outcome) };
}
