// What is kept of a finished match: the result, the final scorecard and each player's figures.
// Raw balls of the repeating demo are thrown away after a while; this is not.
import { buildState, winnerOf } from '../../../shared/scorecard.js';
import { query, transaction } from '../db/pool.js';
import { FIXTURES, TEAMS, fixtureFor } from '../sim/players.js';
import { COMPETITION } from '../../../shared/brand.js';

/** The demo league's season for a run, or null if those teams were not on the schedule then. */
async function seasonOf(client, run, [a, b]) {
  const [first, second] = fixtureFor(run);
  if (a !== first || b !== second) return null;
  const { rows: [row] } = await client.query(
    `INSERT INTO tournaments (name, season) VALUES ($1, $2)
     ON CONFLICT (name, season) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [COMPETITION, Math.floor((run - 1) / FIXTURES.length) + 1]);
  return row.id;
}

/** One line for everyone in both squads. Only the first two innings count. */
function figures(state, team, squad) {
  const innings = state.innings.slice(0, 2);
  const batting = innings.find((i) => i.battingTeam === team);
  const bowling = innings.find((i) => i.bowlingTeam === team);
  return squad.map(({ id, name }) => {
    const bat = batting?.batters[name];
    const ball = bowling?.bowlers[name];
    return {
      player_id: id, batted: Boolean(bat), runs: bat?.runs ?? 0, balls: bat?.balls ?? 0,
      fours: bat?.fours ?? 0, sixes: bat?.sixes ?? 0, dismissed: bat?.out ?? false,
      balls_bowled: ball?.legalBalls ?? 0, runs_conceded: ball?.runs ?? 0, wickets: ball?.wickets ?? 0,
    };
  });
}

/** The XI chosen for the match, or the given line-up, or else the whole squad. */
async function squadOf(client, matchId, teamId, lineup) {
  const chosen = await client.query(
    'SELECT player_id AS id, name FROM match_players WHERE match_id = $1 AND team_id = $2', [matchId, teamId]);
  if (chosen.rows.length) return chosen.rows;
  return (await client.query(
    'SELECT id, name FROM players WHERE team_id = $1 AND ($2::text[] IS NULL OR name = ANY($2))',
    [teamId, lineup ?? null])).rows;
}

async function saveFigures(client, recordId, xiOf, state, teams, { fixedLineups = false } = {}) {
  await client.query('DELETE FROM player_match_stats WHERE match_id = $1', [recordId]);
  for (const team of teams) {
    const rows = figures(state, team.name, await squadOf(client, xiOf, team.id, fixedLineups ? TEAMS[team.name] : null));
    await client.query(
      `INSERT INTO player_match_stats (match_id, team_id, player_id, batted, runs, balls, fours, sixes, dismissed,
                                       balls_bowled, runs_conceded, wickets)
       SELECT $1, $2, x.* FROM jsonb_to_recordset($3::jsonb) AS x(player_id int, batted boolean, runs int, balls int,
              fours int, sixes int, dismissed boolean, balls_bowled int, runs_conceded int, wickets int)`,
      [recordId, team.id, JSON.stringify(rows)]);
  }
}

/** The two teams of a scorecard, batting order first. */
async function teamsOf(client, state) {
  const names = state.innings.length
    ? [state.innings[0].battingTeam, state.innings[0].bowlingTeam]
    : [];
  const { rows } = await client.query('SELECT id, name FROM teams WHERE name = ANY($1)', [names]);
  return names.map((name) => rows.find((r) => r.name === name)).filter(Boolean);
}

/**
 * Records a finished match, inside the writer's transaction. A repeating channel gets a new row
 * for the run; any other match is its own record. Safe to call again with a newer scorecard.
 */
export async function recordResult(client, channel, state, finishedAt) {
  const teams = await teamsOf(client, state);
  if (teams.length !== 2) {
    // Called off before a ball: there is nothing to record but the fact.
    if (!channel.repeats) {
      await client.query(`UPDATE matches SET status = 'abandoned', result = $2, completed_at = $3 WHERE id = $1`,
        [channel.id, state.result, new Date(finishedAt)]);
    }
    return null;
  }
  const [a, b] = teams;
  const winner = winnerOf(state);
  const winnerId = teams.find((t) => t.name === winner)?.id ?? null;
  const status = state.abandoned ? 'abandoned' : 'completed';

  if (!channel.repeats) {
    await client.query(
      `UPDATE matches SET status = $2, winner_team_id = $3, result = $4, scorecard = $5, completed_at = COALESCE(completed_at, $6),
              team_a_id = $7, team_b_id = $8 WHERE id = $1`,
      [channel.id, status, winnerId, state.result, state, new Date(finishedAt), a.id, b.id]);
    await saveFigures(client, channel.id, channel.id, state, teams);
    return channel.id;
  }

  const id = `${channel.id}-${state.run}`;
  const season = await seasonOf(client, state.run, [a.name, b.name]);
  const { rowCount } = await client.query(
    `INSERT INTO matches (id, name, status, channel_id, run, complete, tournament_id, team_a_id, team_b_id,
                          winner_team_id, result, scorecard, completed_at, source)
     VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT DO NOTHING`,
    [id, `${a.name} vs ${b.name}`, status, channel.id, state.run, season, a.id, b.id, winnerId,
      state.result, state, new Date(finishedAt), channel.source]);
  if (rowCount) await saveFigures(client, id, id, state, teams, { fixedLineups: true });
  return id;
}

/** A correction can reopen a finished match: its result and figures go. */
export async function forgetResult(client, matchId) {
  await client.query(
    'UPDATE matches SET winner_team_id = NULL, result = NULL, scorecard = NULL, completed_at = NULL WHERE id = $1', [matchId]);
  await client.query('DELETE FROM player_match_stats WHERE match_id = $1', [matchId]);
}

/** Records finished runs of repeating matches whose balls are still here but have no record. */
export async function backfill() {
  const { rows: missing } = await query(
    `SELECT m.id, m.repeats, m.source, b.run FROM matches m
       JOIN LATERAL (SELECT DISTINCT run FROM balls WHERE match_id = m.id) b ON true
      WHERE m.repeats AND NOT EXISTS (SELECT 1 FROM matches r WHERE r.channel_id = m.id AND r.run = b.run)
      ORDER BY m.id, b.run`);
  for (const { id, repeats, source, run } of missing) {
    const { rows } = await query('SELECT data FROM balls WHERE match_id = $1 AND run = $2 ORDER BY seq', [id, run]);
    const balls = rows.map((r) => r.data);
    const first = balls[0];
    // A run cut short at the start would give a wrong scorecard.
    if (first.innings !== 1 || first.over !== 1 || first.ball !== 1) continue;
    const state = buildState(balls);
    if (state.complete) {
      await transaction((client) => recordResult(client, { id, repeats, source }, state, balls.at(-1).ts));
    }
  }
}
