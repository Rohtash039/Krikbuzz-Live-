// The win estimate. A deliberately simple model that can be explained in full: every delivery
// has the same fixed chances of each outcome, and from those the chance of reaching a target is
// worked out exactly, backwards from the last ball. It knows balls, wickets and runs, and
// nothing about players, pitch or form. The table below is an assumption about Twenty20
// cricket, not something fitted to real matches.
export const MODEL = { 0: 0.33, 1: 0.35, 2: 0.08, 3: 0.005, 4: 0.11, 6: 0.055, wicket: 0.047, extra: 0.033 };

const TOTAL = Object.values(MODEL).reduce((a, b) => a + b, 0);
const RUNS = [0, 1, 2, 3, 4, 6].map((r) => [r, /** @type {Record<number, number>} */ (MODEL)[r] / TOTAL]);
const WICKET = MODEL.wicket / TOTAL;
const EXTRA = MODEL.extra / TOTAL; // a wide or no-ball: one run, and the ball is bowled again
const CAP = 400; // runs beyond this are not worth telling apart
const WICKETS = 10;

/** @type {Map<number, { chase: Float64Array, total: Float64Array, at: (b: number, w: number) => number }>} */
const tables = new Map(); // balls -> { chase, total }

/**
 * chase[b][w][n]: chance of scoring n more with b balls and w wickets in hand (level counts a half).
 * total[b][w][k]: chance that exactly k more runs are scored in what is left of an innings.
 */
/** @param {number} balls */
function tableFor(balls) {
  let table = tables.get(balls);
  if (table) return table;
  const at = (/** @type {number} */ b, /** @type {number} */ w) => (b * (WICKETS + 1) + w) * CAP;
  const chase = new Float64Array((balls + 1) * (WICKETS + 1) * CAP);
  const total = new Float64Array(chase.length);
  for (let b = 0; b <= balls; b++) {
    for (let w = 0; w <= WICKETS; w++) {
      const here = at(b, w);
      chase[here] = 1; // nothing needed
      if (b === 0 || w === 0) {
        chase[here + 1] = 0.5; // one short of winning is a tie, settled by a super over
        total[here] = 1;
        continue;
      }
      const next = at(b - 1, w);
      const down = at(b - 1, w - 1);
      for (let n = 1; n < CAP; n++) {
        let p = WICKET * chase[down + n] + EXTRA * chase[here + n - 1];
        for (const [runs, chance] of RUNS) p += chance * chase[next + Math.max(n - runs, 0)];
        chase[here + n] = p;
      }
      for (let k = 0; k < CAP; k++) {
        let p = WICKET * total[down + k] + (k ? EXTRA * total[here + k - 1] : 0);
        for (const [runs, chance] of RUNS) if (k >= runs) p += chance * total[next + k - runs];
        total[here + k] = p;
      }
    }
  }
  table = { chase, total, at };
  tables.set(balls, table);
  return table;
}

/** @param {number} balls */
const sized = (balls) => tableFor(balls <= 120 ? 120 : 300);

/**
 * Chance of getting `needed` runs from `balls` with `wickets` in hand.
 * @param {number} balls
 * @param {number} wickets
 * @param {number} needed
 * @param {number} [length] balls in a full innings
 */
export function chaseChance(balls, wickets, needed, length = balls) {
  if (needed <= 0) return 1;
  if (needed >= CAP) return 0;
  const { chase, at } = sized(Math.max(balls, length));
  return chase[at(balls, wickets) + needed];
}

/**
 * Chance that the side batting first wins: every total they might reach, against a full chase.
 * @param {any} inn
 * @param {number} balls
 * @param {number} wickets
 */
function defendChance(inn, balls, wickets) {
  const length = inn.maxOvers * 6;
  const { total, at } = sized(length);
  const here = at(balls, wickets);
  let chance = 0;
  for (let k = 0; k < CAP; k++) {
    if (total[here + k]) chance += total[here + k] * (1 - chaseChance(length, inn.maxWickets, inn.runs + k + 1));
  }
  return chance;
}

/**
 * @param {string} first
 * @param {string} second
 * @param {number} chance of the first
 */
const pair = (first, second, chance) => [{ team: first, chance }, { team: second, chance: 1 - chance }];

/**
 * Each side's chance, the side that batted first (in this pair of innings) listed first; or null.
 * @param {any} state
 */
export function winEstimate(state) {
  if (!state?.innings.length || state.complete) return null;
  const inn = state.innings.at(-1);
  if (inn.innings % 2 === 1) {
    const chance = inn.complete
      ? 1 - chaseChance(inn.maxOvers * 6, inn.maxWickets, inn.runs + 1) // waiting for the chase
      : defendChance(inn, inn.ballsRemaining, inn.maxWickets - inn.wickets);
    return pair(inn.battingTeam, inn.bowlingTeam, chance);
  }
  // Level after a pair of innings means a super over, which nothing here can call.
  const chasing = inn.complete ? 0.5
    : chaseChance(inn.ballsRemaining, inn.maxWickets - inn.wickets, inn.requiredRuns, inn.maxOvers * 6);
  return pair(inn.bowlingTeam, inn.battingTeam, 1 - chasing);
}
