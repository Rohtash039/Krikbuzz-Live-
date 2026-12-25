// Sets up data so that every page has something to show, and returns their addresses.
import { ADMIN } from '../helpers/server.js';

export async function everyPage(request) {
  const { token } = await (await request.post('/api/auth/login', { data: ADMIN })).json();
  const headers = { authorization: `Bearer ${token}` };
  // A finished demo match, so results, the table and player figures have something in them.
  for (let i = 0; i < 16 && (await request.get('/api/matches/demo-1')).status() !== 200; i++) {
    await request.post('/api/matches/demo/simulate', { headers, data: { count: 36 } });
  }
  const { teams } = await (await request.get('/api/teams')).json();
  const squads = await Promise.all(teams.slice(0, 2).map(async (t) => (await (await request.get(`/api/teams/${t.id}`)).json()).players));
  const made = async () => (await (await request.post('/api/admin/matches', { headers, data: { teamAId: teams[0].id, teamBId: teams[1].id } })).json()).id;
  const scheduled = await made();
  const started = await made();
  await request.patch(`/api/admin/matches/${started}`, {
    headers, data: { action: 'start', xiA: squads[0].slice(0, 11).map((p) => p.id), xiB: squads[1].slice(0, 11).map((p) => p.id) },
  });
  const { tournaments } = await (await request.get('/api/tournaments')).json();
  // A league to open, and a reported message so the moderators' queue is not empty.
  const { league } = await (await request.post('/api/leagues', { headers, data: { name: 'Friday Club' } })).json();
  const { message } = await (await request.post('/api/matches/demo/chat', { headers, data: { text: 'see you all there' } })).json();
  await request.post(`/api/matches/demo/chat/${message.id}/report`, { headers, data: { reason: 'spam' } });
  return [
    '/', '/leagues', '/moderate', '/matches', '/matches/demo-1', `/matches/${scheduled}`, `/matches/${started}`, `/teams/${teams[0].id}`,
    `/players/${squads[0][0].id}`, '/tournaments', `/tournaments/${tournaments.at(-1).id}`, '/profile', '/admin',
    `/admin/score/${started}`, `/leagues/${league.id}`, '/privacy', '/terms', '/nowhere',
  ];
}
