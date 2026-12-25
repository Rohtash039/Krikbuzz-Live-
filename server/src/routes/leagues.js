import { Router } from 'express';
import { query, transaction } from '../db/pool.js';
import { HttpError } from '../http.js';
import { requireAuth } from '../auth.js';
import { limit, limits } from '../limits.js';
import { board, periodOf } from '../core/boards.js';
import { leaguesOf, leagueFor, createLeague, joinLeague, removeMember } from '../core/leagues.js';
import { idFrom } from './admin.js';
import { check, LeagueName, InviteCode } from '../schemas.js';

export const leagueRoutes = Router();
leagueRoutes.use(requireAuth);

// Codes are short enough to type, so guessing them has to be slow.
const joinTries = limit('league-join', limits.leagueJoinPerUser, 'Too many attempts, try again in a minute');

leagueRoutes.get('/', async (req, res) => res.json({ leagues: await leaguesOf(req.user.id) }));

leagueRoutes.post('/', async (req, res) => {
  res.status(201).json({ league: await createLeague(req.user.id, check(LeagueName, req.body).name) });
});

leagueRoutes.post('/join', async (req, res) => {
  await joinTries(String(req.user.id));
  res.json({ league: await joinLeague(req.user.id, check(InviteCode, req.body).code) });
});

leagueRoutes.get('/:leagueId', async (req, res) => {
  const league = await leagueFor(req.user.id, idFrom(req.params.leagueId));
  const period = periodOf(req.query.period);
  res.json({ league, table: await board({ period: period === 'match' ? 'all' : period, leagueId: league.id, limit: 200 }) });
});

const ownerOnly = (league) => {
  if (!league.owner) throw new HttpError(403, 'Only the league owner can do that');
};

leagueRoutes.delete('/:leagueId', async (req, res) => {
  const league = await leagueFor(req.user.id, idFrom(req.params.leagueId));
  ownerOnly(league);
  await query('DELETE FROM leagues WHERE id = $1', [league.id]);
  res.json({ ok: true });
});

/** "me" leaves; an owner can also remove anyone else. */
leagueRoutes.delete('/:leagueId/members/:userId', async (req, res) => {
  const league = await leagueFor(req.user.id, idFrom(req.params.leagueId));
  const userId = req.params.userId === 'me' ? req.user.id : idFrom(req.params.userId);
  if (userId !== req.user.id) ownerOnly(league);
  await transaction((client) => removeMember(client, league.id, userId));
  res.json({ ok: true });
});
