// Reads a question into names, numbers and concepts. A query may only answer when every word
// is accounted for: "highest partnership" is not "partnership", and an unexplained word such as
// "powerplay" or "against spin" is never silently dropped.
import { ALL_PLAYERS, TEAMS } from '../../sim/players.js';

const UNSUPPORTED = /(?<![\p{L}])(will|would|should|predict\w*|chances?|odds|favou?rite|yesterday|tomorrow|last (match|season|year|game|time)|career|average|record|ever|history|age|old|born|salary|price|ipl|world cup|weather|pitch|toss|venue|stadium|umpire|captain|coach|married|why|opinion|think|best player|kyu|kyun|kyon|hoga|jeetega|jeetegi|jeetenge|jitega|क्यों|होगा|जीतेगा|जीतेगी)(?![\p{L}\p{M}])/u;

const fold = (text) => text.normalize('NFKC').toLowerCase()
  .normalize('NFD').replace(/\u093c/g, '').normalize('NFC').replace(/\u0901/g, '\u0902');

const table = (rows) => new Map(rows.flatMap(([concept, words]) =>
  words.trim().split(/\s+/).map((w) => [fold(w), concept])));

/** Single words that carry meaning. */
const SYNONYMS = table([
  ['RUNS', 'run runs रन'],
  ['SCORE', 'score scores scored scoring total make made makes banaye banaya banae bana bane बनाए बनाया स्कोर'],
  ['WICKET', 'wicket wickets wkt विकेट'],
  ['TOP', 'top highest most best leading maximum max biggest expensive costliest sabse zyada jyada jyaada सबसे ज्यादा अधिक'],
  ['LAST', 'last previous latest recent just aakhri akhri pichla pichhla pichle आखिरी पिछला पिछले'],
  ['CURRENT', 'current currently now present this abhi अभी इस'],
  ['PARTNERSHIP', 'partnership partnerships stand sajhedari साझेदारी'],
  ['ECONOMY', 'economy econ economical'],
  ['DOT', 'dot dots'],
  ['BALL', 'ball balls delivery gend गेंद'],
  ['SIX', 'six sixes chhakka chhakke chakka chakke छक्का छक्के'],
  ['FOUR', 'four fours chauka chauke चौका चौके'],
  ['BOUNDARY', 'boundary boundaries'],
  ['CONCEDED', 'concede conceded conceding leaked'],
  ['FIFTY', 'fifty fifties'],
  ['HUNDRED', 'hundred hundreds century centuries'],
  ['BOWLER', 'bowler bowlers bowled bowling bowls bowl gendbaaz गेंदबाज'],
  ['BATTER', 'batter batters batsman batsmen batting bat ballebaaz बल्लेबाज'],
  ['SCORER', 'scorer scorers getter getters'],
  ['EXTRAS', 'extra extras'],
  ['WIDE', 'wide wides'],
  ['NEED', 'need needs needed required require target chase chasing chahiye चाहिए'],
  ['WIN', 'win wins won winning jeeta जीता'],
  ['RATE', 'rate crr'],
  ['OVER', 'over overs ओवर'],
  ['LEFT', 'left remaining bache bacha बचे'],
  ['OUT', 'out dismissed dismissal आउट'],
  ['FALL', 'fall fallen down gire gira गिरे गिरा'],
  ['COMPARE', 'compare comparison vs versus against khilaf खिलाफ'],
  ['RESULT', 'result'],
  ['WHO', 'who whom anyone anybody kaun kisne कौन किसने'],
  ['ONSTRIKE', 'facing'],
  ['CREASE', 'crease'],
]);

/** @type {any[]} */
const PHRASES = [
  ['strike rate', 'STRIKE_RATE'], ['run rate', 'RATE'], ['scoring rate', 'RATE'], ['रन रेट', 'RATE'], ['स्ट्राइक रेट', 'STRIKE_RATE'], ['dot ball', 'DOT'],
  ['dot balls', 'DOT'], ['no ball', 'NOBALL'], ['no balls', 'NOBALL'], ['leg byes', 'EXTRAS'], ['on strike', 'ONSTRIKE'],
  ['head to head', 'COMPARE'],
  ['run out', 'RUNOUT'], ['right now', 'CURRENT'], ['has the ball', 'HOLDING CURRENT'],
  ['more runs to win', 'NEED'], ['runs to win', 'NEED'], ['more to win', 'NEED'],
  ['gone for', 'CONCEDED'], ['went for', 'CONCEDED'], ['go for', 'CONCEDED'],
  ['give away', 'CONCEDED'], ['gave away', 'CONCEDED'], ['given away', 'CONCEDED'],
  ['this match', null], ['this game', null], ['two teams', null], ['both teams', null],
].map(([text, concept]) => [/** @type {string} */ (text).split(' '), concept]);

/** Words that change nothing about which query is meant. */
const STOP = new Set(fold(`a an the is are was were be been of in on at for to and or so far how many much me tell
  give show us please can you i we what which there here do does did has have had got get take taken took taker by from
  with match game innings team teams side they them their it any playing going happened hit hits doing performance performing perform figures stats out of
  kya hai hain tha thi ka ke ki ne ko se mein me par tak kitna kitne kitni hua hue diya diye liya liye liye kiya kar
  raha rahe rahi batao bataye bata lage laga mara maara mare maare lagaye lagaya lad guy man player
  kaisa kaisi kaise कैसा कैसी कैसे
  क्या है हैं था का के की ने को से में पर तक कितना कितने कितनी हुआ हुए दिया दिए लिया लिए रहा रहे बताओ बताएं मारे लगे`)
  .split(/\s+/).filter((w) => w !== 'out'));

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

const HINDI = {
  'Mumbai Monsoon': 'मुंबई', 'Chennai Cyclones': 'चेन्नई', 'Delhi Falcons': 'दिल्ली', 'Kolkata Comets': 'कोलकाता',
  'Bengaluru Blazers': 'बेंगलुरु', 'Punjab Panthers': 'पंजाब',
};
const CODES = {
  'Mumbai Monsoon': 'mum', 'Chennai Cyclones': 'che', 'Delhi Falcons': 'del', 'Kolkata Comets': 'kol',
  'Bengaluru Blazers': 'blr', 'Punjab Panthers': 'pun',
};

/** Ways to name a team: in full, by either half of its name, by code and in Hindi. */
function aliases(name) {
  const words = fold(name).split(/\s+/);
  // A short or everyday word of a new team's name would swallow part of a question.
  const halves = [words[0], words.at(-1)].filter((w) => CODES[name] || (w.length > 3 && !STOP.has(w) && !SYNONYMS.has(w)));
  return {
    name,
    phrases: [words, ...halves.map((w) => [w]), ...(CODES[name] ? [[CODES[name]]] : []), ...(HINDI[name] ? [[fold(HINDI[name])]] : [])],
  };
}

/** The seeded six and their players: what a question can name when a match brings nothing else. */
const BUILT_IN = { players: ALL_PLAYERS, teams: Object.keys(TEAMS) };

/** Removes each occurrence of `phrase` from the words, returning how many there were. */
function take(words, phrase) {
  let found = 0;
  for (let i = 0; i + phrase.length <= words.length; i++) {
    if (phrase.every((w, j) => words[i + j] === w)) {
      words.splice(i, phrase.length);
      found++;
      i--;
    }
  }
  return found;
}

/** Takes the first match of a pattern over the words; each pattern item is a test or 'NUMBER'. */
function takePattern(words, pattern) {
  for (let i = 0; i + pattern.length <= words.length; i++) {
    /** @type {number | null} */
    let number = null;
    const hit = pattern.every((test, j) => {
      const word = words[i + j];
      if (test === 'NUMBER') {
        const m = word.match(/^(\d+)(?:st|nd|rd|th|वें|वे)?$/u);
        if (m) number = Number(m[1]);
        return Boolean(m);
      }
      if (test === 'ORDINAL') {
        const m = word.match(/^(\d+)(?:st|nd|rd|th)$/);
        if (m) number = Number(m[1]);
        return Boolean(m);
      }
      return test.split('|').includes(word);
    });
    if (hit) {
      words.splice(i, pattern.length);
      return number ?? true;
    }
  }
  return null;
}

const OVER = 'over|overs|ओवर';
const INNINGS = fold('innings|inning|पारी');

const SHORTHAND = {
  rrr: 'required run rate', crr: 'run rate', wkt: 'wicket', wkts: 'wickets', sr: 'strike rate', econ: 'economy',
  whats: 'what is', hows: 'how is', whos: 'who is',
};

/** `names` are the players and teams of the match asked about. */
/** @returns {any} `{ refuse: true }`, or what was recognised and what was not. */
export function parse(question, names = BUILT_IN) {
  const PLAYERS = names.players.map((name) => ({ name, parts: fold(name).split(/\s+/) }));
  const TEAM_ALIASES = names.teams.map(aliases);
  const text = fold(question)
    .replace(/(?<![\p{L}])(rrr|crr|wkts?|sr|econ|whats|hows|whos)(?![\p{L}])/gu, (w) => SHORTHAND[w])
    .replace(/['’]s(?![\p{L}])/gu, '').trim();
  if (UNSUPPORTED.test(text)) return { refuse: true };
  const words = text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const concepts = new Set();
  /** @type {any} */
  const found = { players: [], teams: [], innings: null, overNo: null, afterOvers: null, lastOvers: null };

  for (const player of PLAYERS) if (take(words, player.parts)) found.players.push(player.name);
  // A first name or surname alone, if only one player has it.
  for (const word of [...words]) {
    const owners = PLAYERS.filter((p) => p.parts.includes(word));
    if (owners.length === 1 && take(words, [word]) && !found.players.includes(owners[0].name)) {
      found.players.push(owners[0].name);
    }
  }
  for (const team of TEAM_ALIASES) {
    if (team.phrases.reduce((n, phrase) => n + take(words, phrase), 0)) found.teams.push(team.name);
  }

  for (const [number, ordinal] of [[1, 'first|1st|pehli|pahli|पहली'], [2, 'second|2nd|dusri|doosri|दूसरी']]) {
    if (takePattern(words, [fold(ordinal), INNINGS])) found.innings = number;
  }
  if (take(words, ['powerplay']) + take(words, ['power', 'play']) + take(words, [fold('पावरप्ले')])) concepts.add('POWERPLAY');

  // Number words become digits ("ten overs"), except the cricket ones that mean a shot.
  for (let i = 0; i < words.length; i++) {
    const n = NUMBER_WORDS.indexOf(words[i]);
    if (n >= 0 && new RegExp(`^(${OVER})$`, 'u').test(words[i + 1] ?? '')) words[i] = String(n + 1);
  }
  // "the last 5 overs": a stretch, not one over.
  found.lastOvers = takePattern(words, [fold('last|previous|aakhri|akhri|pichle|आखिरी|पिछले'), 'NUMBER', fold(OVER)]);
  found.afterOvers =
    takePattern(words, [fold('after|baad|बाद|at'), 'NUMBER', fold(OVER)])
    ?? takePattern(words, ['NUMBER', fold(OVER), fold('ke|के'), fold('baad|बाद')])
    ?? takePattern(words, [fold('first|pehle|pahle|पहले'), 'NUMBER', fold(OVER)])
    ?? takePattern(words, ['NUMBER', fold(OVER), fold('mein|me|में')]);
  found.overNo =
    takePattern(words, [fold(OVER), 'number', 'NUMBER'])
    ?? takePattern(words, [fold(OVER), 'NUMBER'])
    ?? takePattern(words, ['ORDINAL', fold(OVER)])
    ?? (takePattern(words, ['first', 'over']) ? 1 : null);

  for (const [phrase, meaning] of PHRASES) {
    if (take(words, phrase) && meaning) for (const concept of meaning.split(' ')) concepts.add(concept);
  }
  const unknown = [];
  for (const word of words) {
    const concept = SYNONYMS.get(word);
    if (concept) concepts.add(concept);
    else if (!STOP.has(word)) unknown.push(word);
  }
  return { concepts, unknown, ...found };
}
