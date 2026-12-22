// Decides whether LLM-written text may be shown. It is a closed vocabulary: every word must be
// one we approved for that outcome, or a slot for a name from the facts. So an outsider's name,
// an invented shot or field position, an injury or a crowd can't get through, because none of
// those words is on the list. When in doubt the answer is no, and the built-in line stays.

const words = (text) => new Set(text.trim().split(/\s+/));

// Words that claim nothing about what happened.
const COMMON = words(`
  a an the and but or so as at by for from in into of to up with is are be been was it its it's this that that's
  these those there there's here now then just only also too very quite well he his him they their them
  batter bowler batting bowling bat side team delivery ball balls over score scoreboard total tally run runs
  has have had down away worth gets get got takes take taken makes make made gives give gave keeps keep kept adds add added finds find found
  sends send sent puts put picks pick picked collects collect collected moves move comes come goes go
  good nicely fine neat tidy smart sharp steady solid calm careful firm confident simple quick easy lovely
  great superb brilliant excellent useful handy vital important big valuable welcome more another
  moment pressure contest match innings crease
  faces facing meets sees receives delivers confronts continues bowls nice moving what how way time once off on onto
  things ticking deal deals with work job business count counts matters play plays
`);

const NEGATION = 'no not nothing none without cannot can\'t couldn\'t';
const WICKET = 'out wicket gone departs departure dismissed dismissal breakthrough strikes end walk walks back falls fall down lost loses removes removed claim claims success blow breaks';
const EXTRA = 'extra extras free gift bonus';

const BY_OUTCOME = {
  dot: `${NEGATION} dot scoreless quiet quietly dry held holds builds building stays unchanged same runless denied denies frustrating patience addition anything`,
  'run:1': 'single one singles rotates rotate rotating strike swaps swap ends',
  'run:2': 'two couple twice pair running back return returns',
  'run:3': 'three running back return returns hard',
  'run:4': 'four fours boundary rope fence ropes reaches races away hits hit struck stroke shot punishes punished costly price pays beats',
  'run:6': 'six sixes maximum boundary rope clears cleared clearing sails sailing high huge massive launches launched smashes hits hit struck stroke shot enormous powerful power all gone',
  wide: `wide wides strays stray penalty ${EXTRA}`,
  noball: `no oversteps overstep ${EXTRA}`,
  bye: `bye byes sneaked sneak stolen steal steals ${EXTRA}`,
  legbye: `leg bye byes pad body sneaked sneak stolen steal steals ${EXTRA}`,
  'wicket:caught': `${WICKET} caught catch catches held holds hands safely`,
  'wicket:bowled': `${WICKET} bowled bowls stumps stump timber clean cleans rattled rattles knocks knocked bails`,
  'wicket:lbw': `${WICKET} lbw leg before trapped traps plumb front given`,
  'wicket:stumped': `${WICKET} stumped stumping bails whips whipped keeper`,
  'wicket:runout': `${WICKET} run runout direct short ground throw thrown`,
};

/** The words a line for this outcome may use. */
export function vocabularyFor(key) {
  const [kind] = key.split(':');
  const specific = BY_OUTCOME[key] ?? BY_OUTCOME[kind] ?? '';
  // An extra worth exactly one run may say so.
  const one = /^(wide|noball|bye|legbye):1$/.test(key) ? ' one single' : '';
  return new Set([...COMMON, ...words(specific + one)]);
}

// A run-out is not the bowler's wicket, so a line about one never names them.
export const slotsFor = (key) => [
  'batter',
  ...(key === 'wicket:runout' ? [] : ['bowler']),
  ...(/^wicket:(caught|stumped|runout)$/.test(key) ? ['fielder'] : []),
  'runs',
];

// Ordinary words that, in the wrong place, claim runs were scored.
const SCORING = new Set(['run', 'runs', 'add', 'adds', 'added', 'total', 'move', 'moves', 'moving', 'ticking']);
const COLLECTING = new Set(['pick', 'picks', 'picked', 'collect', 'collects', 'collected']); // fine for a wicket
const NEGATED = /(?<![\p{L}])(no|not|nothing|none|without|cannot|can't|couldn't|unchanged|same|scoreless|runless)(?![\p{L}])/iu;

/** Why the line's claim about runs contradicts the outcome, or null. */
function scoringProblem(bare, key, line) {
  if (key.startsWith('wicket')) {
    const said = tokens(bare.replace(/\bruns? ?out\b/gi, ' '));
    return said.some((w) => SCORING.has(w)) ? 'claims runs on a wicket' : null;
  }
  // Wide and no-ball penalties are the team's runs, not the batter's.
  // Byes and leg byes are not the batter's either, though batters are said to take them.
  if ((/^(wide|noball)/.test(key) && /\b(gives|for) \{batter\}|\{batter\} (takes|gets|adds|collects|picks)\b/i.test(line))
    || (/^(wide|noball|bye|legbye)/.test(key) && /\{batter\}['’]s (tally|score)/i.test(line))) {
    return 'credits the batter';
  }
  // A single or a three hands the strike over (bar the last ball of an over), so nobody "keeps" it.
  if (/^run:[13]$/.test(key) && /\bkeeps?\b[^.!?]*\bstrike\b/i.test(bare)) return 'wrong about the strike';
  if (key === 'dot') {
    // "Scoreless" alone says they have no runs at all.
    if (/\bscoreless\b(?! (ball|delivery|this))/i.test(bare)) return 'claims more than this ball';
    const claims = tokens(bare).some((w) => SCORING.has(w) || COLLECTING.has(w));
    return claims && !NEGATED.test(bare) ? 'claims a run on a dot ball' : null;
  }
  return /^run:[2-9]/.test(key) && /\ba run\b|\bsingle\b/i.test(bare) ? 'wrong number of runs' : null;
}

const tokens = (text) => (text.toLowerCase().replace(/’/g, "'").match(/\p{L}+(?:'\p{L}+)*/gu) ?? [])
  .map((w) => w.replace(/'s$/, ''))
  .filter(Boolean);

/** Returns why a template is unacceptable for this outcome, or null if it is fine. */
export function templateProblem(text, key) {
  if (typeof text !== 'string') return 'not text';
  const line = text.trim();
  if (!line || line.length > 160 || line.includes('\n')) return 'bad length';
  const allowed = slotsFor(key);
  for (const [, slot] of line.matchAll(/\{([^}]*)\}/g)) {
    if (!allowed.includes(slot)) return `unknown slot {${slot}}`;
  }
  const bare = line.replace(/\{[a-z]+\}(?:['’]s)?/g, ' '); // "{bowler}'s" is fine
  if (/[{}]/.test(bare)) return 'broken slot';
  if (/\p{N}/u.test(bare)) return 'contains a number';
  if (/[^\p{L}\s.,!?;:'’\-–—]/u.test(bare)) return 'unexpected characters';
  // Roles the wrong way round: nobody scores off the batter or bowls to the bowler.
  if (!key.startsWith('wicket') && /\boff \{batter\}|\bto \{bowler\}/i.test(line)) return 'roles swapped';
  if (/\{batter\} (bowls|delivers)\b|\{bowler\} receives\b/i.test(line)) return 'roles swapped';
  // "rotates the strike" and "on strike" are facts; "a calm strike" describes a shot.
  if (/(?<!\b(?:the|on) )\bstrike\b/i.test(line)) return 'describes a shot';
  // Seen from the model when short of words: "gets a ball from X had dot".
  if (/(?<!\ba )\bdot\b(?! ball)/i.test(line)) return 'broken sentence';
  if (key.startsWith('run') && /\{bowler\} (takes|hits|picks|collects|gets|smashes|launches)\b/i.test(line)) return 'roles swapped';
  const vocabulary = vocabularyFor(key);
  const unknown = tokens(bare).find((w) => !vocabulary.has(w));
  return unknown ? `word not allowed: ${unknown}` : scoringProblem(bare, key, line);
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Puts the slots back into a finished line, so it can be held to the same rules. */
export function unfill(line, values) {
  let text = line;
  const named = ['batter', 'bowler', 'fielder'].filter((slot) => values[slot]);
  const swap = (part, slot) => {
    text = text.replace(new RegExp(`(?<![\\p{L}])${escape(part)}(?![\\p{L}])`, 'gu'), `{${slot}}`);
  };
  // Every full name first, then first names and surnames used on their own.
  for (const slot of named) swap(values[slot], slot);
  for (const slot of named) for (const part of values[slot].split(' ')) swap(part, slot);
  if (values.runs != null) text = text.replace(new RegExp(`(?<![\\p{N}.])${values.runs}(?![\\p{N}])`, 'gu'), '{runs}');
  return text;
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const TENS = { thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
const valueOf = (word) => (NUMBER_WORDS.includes(word) ? NUMBER_WORDS.indexOf(word) : TENS[word]);

const SUMMARY_WORDS = words(`
  a an the and but with for of in on at to by from as was were is it its his their he they who which while
  top scored scorer scoring score led leading way anchored anchor innings knock effort best made making hit
  pick picked bowlers bowler bowling attack claimed claiming taking took wicket wickets conceding conceded
  runs run balls ball off over overs biggest most expensive cost costing went came finished finishing
  just only also impressive fine superb brilliant excellent great useful valuable key standout stood out
`);

/**
 * A reworded highlight may only use the original's words, names and numbers, plus a few
 * neutral words.
 */
export function summaryProblem(line, original, names) {
  if (typeof line !== 'string' || !line.trim() || line.length > 250 || line.includes('\n')) return 'bad length';
  const strip = (text) => names.reduce((t, name) => t.split(name).join(' '), text);
  const digits = (text) => (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  const source = strip(original);
  const candidate = strip(line);
  const numbers = new Set([...digits(source), ...tokens(source).map(valueOf).filter((n) => n != null)]);
  if (digits(candidate).some((n) => !numbers.has(n))) return 'number not in the facts';
  const allowed = new Set(tokens(source));
  for (const word of tokens(candidate.replace(/-/g, ' '))) {
    const value = valueOf(word);
    if (value != null) {
      if (!numbers.has(value)) return `number not in the facts: ${word}`;
    } else if (!allowed.has(word) && !SUMMARY_WORDS.has(word)) return `word not allowed: ${word}`;
  }
  return null;
}
