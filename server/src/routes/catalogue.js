// Public pages about teams, players and tournaments. All read-only.
import { Router } from 'express';
import { query } from '../db/pool.js';
import { HttpError } from '../http.js';
import { finishedMatches, summaryOf } from '../core/records.js';
import { standings } from '../core/standings.js';
import { idFrom } from './admin.js';

export const catalogueRoutes = Router();

// Checked against the ETag on every use, never kept blind: the admin page reloads these lists
// straight after adding to them.
catalogueRoutes.use((req, res, next) => {
  if (req.method === 'GET' && /^\/(teams|players|tournaments)(\/|$)/.test(req.path)) res.set('Cache-Control', 'no-cache');
  next();
});

async function one(sql, params, what) {
  const { rows: [row] } = await query(sql, params);
  if (!row) throw new HttpError(404, `${what} not found`);
  return row;
}

catalogueRoutes.get('/teams', async (_req, res) => {
  res.json({ teams: (await query('SELECT id, name, code, color, deep FROM teams ORDER BY name')).rows });
});

catalogueRoutes.get('/teams/:teamId', async (req, res) => {
  const id = idFrom(req.params.teamId);
  const team = await one('SELECT id, name, code, color, deep FROM teams WHERE id = $1', [id], 'Team');
  const { rows: players } = await query('SELECT id, name FROM players WHERE team_id = $1 ORDER BY position', [id]);
  const record = await one(
    `SELECT count(*)::int AS played,
            count(*) FILTER (WHERE winner_team_id = $1)::int AS won,
            count(*) FILTER (WHERE winner_team_id <> $1)::int AS lost,
            count(*) FILTER (WHERE winner_team_id IS NULL AND status = 'completed')::int AS tied
       FROM matches WHERE status IN ('completed', 'abandoned') AND $1 IN (team_a_id, team_b_id)`, [id], 'Team');
  const matches = (await finishedMatches({ teamId: id, limit: 10 })).map(summaryOf);
  res.json({ team, players, record, matches });
});

catalogueRoutes.get('/players/:playerId', async (req, res) => {
  const id = idFrom(req.params.playerId);
  const row = await one(
    `SELECT p.id, p.name, t.id AS "teamId", t.name AS "teamName", t.code, t.color
       FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = $1`, [id], 'Player');
  const totals = await one(
    `SELECT count(*)::int AS matches,
            count(*) FILTER (WHERE batted)::int AS innings,
            COALESCE(sum(runs), 0)::int AS runs, COALESCE(sum(balls), 0)::int AS balls,
            COALESCE(max(runs), 0)::int AS highest,
            count(*) FILTER (WHERE batted AND NOT dismissed)::int AS "notOut",
            count(*) FILTER (WHERE dismissed)::int AS dismissals,
            COALESCE(sum(fours), 0)::int AS fours, COALESCE(sum(sixes), 0)::int AS sixes,
            COALESCE(sum(balls_bowled), 0)::int AS "ballsBowled",
            COALESCE(sum(runs_conceded), 0)::int AS conceded, COALESCE(sum(wickets), 0)::int AS wickets
       FROM player_match_stats WHERE player_id = $1`, [id], 'Player');
  const { rows: [best = null] } = await query(
    `SELECT wickets, runs_conceded AS runs FROM player_match_stats WHERE player_id = $1 AND balls_bowled > 0
      ORDER BY wickets DESC, runs_conceded LIMIT 1`, [id]);
  const { rows: recent } = await query(
    `SELECT m.id AS "matchId", m.name AS "matchName", m.completed_at AS "completedAt", s.batted, s.runs, s.balls,
            s.dismissed, s.balls_bowled AS "ballsBowled", s.runs_conceded AS conceded, s.wickets
       FROM player_match_stats s JOIN matches m ON m.id = s.match_id
      WHERE s.player_id = $1 ORDER BY m.completed_at DESC, m.id DESC LIMIT 10`, [id]);
  const { teamId, teamName, code, color, ...player } = row;
  const { matches, innings, runs, balls, highest, notOut, dismissals, fours, sixes, ballsBowled, conceded, wickets } = totals;
  const ratio = (a, b, scale = 1) => (b ? Math.round((a * scale * 100) / b) / 100 : null);
  res.json({
    player: { ...player, team: { id: teamId, name: teamName, code, color } },
    batting: {
      matches, innings, runs, balls, highest, notOut, fours, sixes,
      average: ratio(runs, dismissals), strikeRate: ratio(runs, balls, 100),
    },
    bowling: { balls: ballsBowled, runs: conceded, wickets, economy: ratio(conceded, ballsBowled, 6), best },
    recent,
  });
});

catalogueRoutes.get('/tournaments', async (req, res) => {
  const before = req.query.before ? idFrom(req.query.before) : null;
  const { rows } = await query(
    `SELECT t.id, t.name, t.season, count(m.id) FILTER (WHERE m.status IN ('completed', 'abandoned'))::int AS played
       FROM tournaments t LEFT JOIN matches m ON m.tournament_id = t.id
      WHERE ($1::int IS NULL OR t.id < $1) GROUP BY t.id ORDER BY t.id DESC LIMIT 20`, [before]);
  res.json({ tournaments: rows });
});

catalogueRoutes.get('/tournaments/:tournamentId', async (req, res) => {
  const id = idFrom(req.params.tournamentId);
  const tournament = await one('SELECT id, name, season FROM tournaments WHERE id = $1', [id], 'Tournament');
  const finished = await finishedMatches({ tournamentId: id, limit: 100 });
  const table = standings(finished.map((m) => ({
    status: m.status, winner: m.winner, teams: [m.teamA, m.teamB], scorecard: m.scorecard,
  })));
  const { rows: teams } = await query('SELECT id, name FROM teams WHERE name = ANY($1)', [table.map((r) => r.team)]);
  res.json({ tournament, table, teams, matches: finished.map(summaryOf) });
});
