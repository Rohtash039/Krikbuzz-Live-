// The exact outcome of a delivery, and the names and number a template's slots take.

/** Everything the simulator bowls today. Others fall back to built-in lines. */
export const OUTCOMES = [
  'dot', 'run:1', 'run:2', 'run:3', 'run:4', 'run:6', 'wide:1', 'noball:1', 'legbye:1',
  'wicket:caught', 'wicket:bowled', 'wicket:lbw', 'wicket:stumped', 'wicket:runout',
];

export function outcomeKey({ runs, extraType, total, wicket }) {
  if (wicket) return `wicket:${wicket.kind}`;
  if (extraType) return `${extraType}:${total}`;
  return runs ? `run:${runs}` : 'dot';
}

/** How many LLM variants to hold: more for the outcomes heard most. */
export const targetFor = (key) =>
  (key === 'dot' || key === 'run:1' ? 30 : ['run:2', 'run:4', 'run:6'].includes(key) ? 15 : 10);

export const DESCRIPTIONS = {
  dot: 'a dot ball: no run scored', 'run:1': 'the batter takes one run', 'run:2': 'the batter takes two runs',
  'run:3': 'the batter takes three runs', 'run:4': 'the batter hits a four', 'run:6': 'the batter hits a six',
  'wide:1': 'a wide ball, one extra run', 'noball:1': 'a no ball, one extra run', 'legbye:1': 'one leg bye',
  'wicket:caught': 'the batter is out, caught by a fielder', 'wicket:bowled': 'the batter is out, bowled',
  'wicket:lbw': 'the batter is out lbw', 'wicket:stumped': 'the batter is out, stumped',
  'wicket:runout': 'the batter is run out by a fielder',
};

export const valuesOf = (ball) => ({
  batter: ball.wicket?.playerOut ?? ball.striker,
  bowler: ball.bowler,
  fielder: ball.wicket?.fielder ?? null,
  runs: ball.total,
});

export function fill(text, ball) {
  const values = valuesOf(ball);
  return text.replace(/\{(batter|bowler|fielder|runs)\}/g, (_, slot) => String(values[slot]));
}
