// Cricket phrases built from scorecard data, so they can be said in either language.
import { outcomeOf } from '../../../shared/scorecard.js';
import { t } from './index.js';

export const inningsName = (n) => {
  if (n === 1) return t('innings.first');
  if (n === 2) return t('innings.second');
  return n > 4 ? t('innings.superOverN', { number: Math.ceil((n - 2) / 2) }) : t('innings.superOver');
};

/** The wording of a result given as facts (see outcomeOf), or `fallback` when there are none. */
export const outcomeText = (outcome, fallback = null) => (outcome ? t(`result.${outcome.key}`, outcome) : fallback);

/** The result line of a finished scorecard, or null. */
export const resultText = (state) => outcomeText(outcomeOf(state), state?.result ?? null);

/** How a batter was out, or "not out". Older scorecards only have the English line. */
export function howOut(batter) {
  if (!batter.out) return t('how.notOut');
  const { dismissal } = batter;
  if (dismissal) return t(`how.${dismissal.kind}`, dismissal);
  const fixed = { 'retired out': 'how.retiredOut', 'timed out': 'how.timedOut' }[batter.howOut];
  return fixed ? t(fixed) : batter.howOut;
}
