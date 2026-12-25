// Matches read from the database: finished ones and ones still to come.
import { outcomeOf } from '../../../shared/scorecard.js';
import { query } from '../db/pool.js';

const SELECT = `
  SELECT m.id, m.name, m.status, m.channel_id AS "channelId", m.run, m.result, m.venue, m.max_overs AS "maxOvers",
         m.starts_at AS "startsAt", m.completed_at AS "completedAt", m.tournament_id AS "tournamentId",
         a.name AS "teamA", b.name AS "teamB", w.name AS winner, m.scorecard
    FROM matches m
    LEFT JOIN teams a ON a.id = m.team_a_id
    LEFT JOIN teams b ON b.id = m.team_b_id
    LEFT JOIN teams w ON w.id = m.winner_team_id`;
const FINISHED = `m.status IN ('completed', 'abandoned')`;

const scoreOf = (scorecard) => scorecard?.innings.map((i) => (
  { team: i.battingTeam, runs: i.runs, wickets: i.wickets, overs: i.overs, runRate: i.runRate })) ?? [];

/** The same shape as a live match, so a list can show both. */
export const summaryOf = (row) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  lastSeq: 0,
  teams: [row.teamA, row.teamB].filter(Boolean),
  score: scoreOf(row.scorecard),
  result: row.result,
  // A match called off before the toss has no scorecard to say so.
  outcome: outcomeOf(row.scorecard) ?? (row.status === 'abandoned' ? { key: 'abandoned' } : null),
  winner: row.winner,
  openPrediction: null,
  venue: row.venue,
  startsAt: row.startsAt,
  completedAt: row.completedAt,
  tournamentId: row.tournamentId,
});

/** A match that is not a live channel: the record of a run, or one that has finished. */
export async function findRecord(id) {
  const { rows: [row] } = await query(
    `${SELECT} WHERE m.id = $1 AND (m.channel_id IS NOT NULL OR ${FINISHED} OR m.status = 'scheduled')`, [id]);
  return row ?? null;
}

export const scheduledMatches = async () => (await query(
  `${SELECT} WHERE m.status = 'scheduled' ORDER BY m.starts_at NULLS LAST, m.id LIMIT 20`)).rows;

/** Newest first; `before` pages back. */
/** @param {{ before?: Date | null, limit?: number, tournamentId?: number | null, teamId?: number | null }} [options] */
export const finishedMatches = async ({ before = null, limit = 20, tournamentId = null, teamId = null } = {}) => (await query(
  `${SELECT}
    WHERE ${FINISHED} AND m.completed_at IS NOT NULL -- lets the partial index serve this
      AND ($1::timestamptz IS NULL OR m.completed_at < $1)
      AND ($3::int IS NULL OR m.tournament_id = $3)
      AND ($4::int IS NULL OR $4 IN (m.team_a_id, m.team_b_id))
    ORDER BY m.completed_at DESC, m.id DESC LIMIT $2`,
  [before, limit, tournamentId, teamId])).rows;
