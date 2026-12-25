// The shapes the scorecard reducer (shared/scorecard.js) reads and builds. Types only.

export interface Wicket { kind: string; playerOut: string; fielder?: string | null }

/** One delivery, as logged and sent to fans. */
export interface Ball {
  type?: string;
  seq?: number;
  run: number;
  innings: number;
  over: number;
  ball: number;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
  /** Off the bat. */
  runs: number;
  extras: number;
  total?: number;
  extraType: string | null;
  wicket: Wicket | null;
  /** How mixed extras split, e.g. a no-ball with byes. */
  breakdown?: Record<string, number>;
  target?: number | null;
  maxOvers?: number;
  boundary?: boolean;
  superOver?: boolean;
}

export interface Batter {
  name: string;
  order: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  howOut: string | null;
  retired: boolean;
  dismissal?: { kind: string; bowler: string; fielder?: string | null };
}

export interface Bowler { name: string; legalBalls: number; overs: string; runs: number; wickets: number; economy: number }

export interface Over { over: number; runs: number; bowler: string | null }

export interface Stand { runs: number; balls: number; pair?: string[]; wicket?: number | null }

/** Something worth remembering: a wicket, a milestone, a big over. */
export interface Moment { kind: string; at?: string; score?: string; [detail: string]: unknown }

export interface Innings {
  innings: number;
  maxOvers: number;
  maxWickets: number;
  freeHit: boolean;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  deliveries: number;
  overs: string;
  runRate: number;
  extras: Record<'wide' | 'noball' | 'bye' | 'legbye' | 'penalty' | 'total', number>;
  batters: Record<string, Batter>;
  bowlers: Record<string, Bowler>;
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
  overRuns: number;
  overNumber: number;
  thisOver: string[];
  lastOver: Over | null;
  overRunsList: Over[];
  partnership: Stand;
  partnerships: Stand[];
  moments: Moment[];
  fallOfWickets: { wicket: number; runs: number; overs: string; player: string }[];
  requiredRuns: number | null;
  ballsRemaining: number;
  requiredRate: number | null;
  complete: boolean;
}

export interface MatchState {
  run: number;
  innings: Innings[];
  result: string | null;
  complete: boolean;
  maxOvers?: number;
  abandoned?: boolean;
  superOver?: boolean;
  superOvers?: number;
  nextTarget?: number;
  nextOver?: { innings: number; over: number; bowler: string };
}

/** A logged entry: a ball, or something a scorer did between balls. */
export type MatchEvent = any;
