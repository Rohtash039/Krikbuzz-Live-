// The API described as OpenAPI 3.1, served at /api/openapi.json. What goes in is generated from
// the same schemas the routes check against; a test fails if a route is missing here.
import * as z from 'zod';
import * as S from './schemas.js';

const anyone = 'anyone';
const fan = 'fan'; // signed in
const mod = 'moderator or admin';
const admin = 'admin';

/**
 * [method, path, who, summary, extra]
 * @type {[string, string, string, string, { body?: any, query?: any, status?: number }?][]}
 */
export const ROUTES = [
  ['get', '/api/health', anyone, 'The process is up'],
  ['get', '/api/ready', anyone, 'The database answers and the demo is bowling (503 if not)'],
  ['get', '/api/openapi.json', anyone, 'This description'],

  ['get', '/api/auth/providers', anyone, 'Which sign-in methods are enabled'],
  ['get', '/api/auth/google', anyone, 'Start Google sign-in'],
  ['get', '/api/auth/google/callback', anyone, 'Complete Google sign-in'],
  ['post', '/api/auth/signup', anyone, 'Create an account; returns a token at once', { body: S.Signup }],
  ['post', '/api/auth/login', anyone, 'Sign in', { body: S.Login }],
  ['post', '/api/auth/refresh', anyone, 'Trade the refresh cookie for a new token'],
  ['post', '/api/auth/logout', anyone, 'End this session'],
  ['post', '/api/auth/logout-all', fan, 'End every session'],
  ['get', '/api/auth/me', fan, 'Who is signed in'],
  ['post', '/api/auth/verify', anyone, 'Confirm an email address', { body: S.Verify }],
  ['post', '/api/auth/resend', fan, 'Send the confirmation again'],
  ['post', '/api/auth/forgot', anyone, 'Ask for a password reset link', { body: S.Forgot }],
  ['post', '/api/auth/reset', anyone, 'Choose a new password with a reset link', { body: S.Reset }],
  ['post', '/api/auth/change-password', fan, 'Change password', { body: S.ChangePassword }],

  ['patch', '/api/me', fan, 'Change display name', { body: S.Rename }],
  ['delete', '/api/me', fan, 'Delete the account', { body: S.DeleteAccount }],
  ['get', '/api/me/predictions', fan, 'Your predictions, newest first', { query: S.Before }],
  ['get', '/api/me/stats', fan, 'Accuracy, streaks and badges'],
  ['get', '/api/me/export', fan, 'Everything held about you'],
  ['get', '/api/me/blocks', fan, 'People you have blocked'],
  ['post', '/api/me/blocks', fan, 'Block someone', { body: S.Block, status: 201 }],
  ['delete', '/api/me/blocks/{userId}', fan, 'Unblock'],
  ['delete', '/api/me/chat/{messageId}', fan, 'Delete your own message'],

  ['get', '/api/leagues', fan, 'Your private leagues'],
  ['post', '/api/leagues', fan, 'Start a league', { body: S.LeagueName, status: 201 }],
  ['post', '/api/leagues/join', fan, 'Join by invite code', { body: S.InviteCode }],
  ['get', '/api/leagues/{leagueId}', fan, 'A league and its table (members only)', { query: S.PeriodQuery }],
  ['delete', '/api/leagues/{leagueId}', fan, 'Remove the league (owner)'],
  ['delete', '/api/leagues/{leagueId}/members/{userId}', fan, 'Leave ("me"), or remove someone (owner)'],

  ['get', '/api/teams', anyone, 'Teams'],
  ['get', '/api/teams/{teamId}', anyone, 'A team, its squad and results'],
  ['get', '/api/players/{playerId}', anyone, 'A player and their figures'],
  ['get', '/api/tournaments', anyone, 'Tournaments', { query: S.Before }],
  ['get', '/api/tournaments/{tournamentId}', anyone, 'A tournament and its points table'],

  ['get', '/api/matches', anyone, 'Live, upcoming and finished matches', { query: S.MatchesQuery }],
  ['get', '/api/matches/{id}', anyone, 'One match'],
  ['get', '/api/matches/{id}/balls', anyone, 'Every ball after `since`; `limit` pages', { query: S.BallsQuery }],
  ['get', '/api/matches/{id}/scorecard', anyone, 'The match as it stands'],
  ['get', '/api/matches/{id}/summaries', anyone, 'Innings summaries'],
  ['get', '/api/matches/{id}/catch-up', anyone, 'Summaries, leaderboard and chat in one reply'],
  ['get', '/api/matches/{id}/leaderboard', anyone, 'Prediction leaderboard', { query: S.PeriodQuery }],
  ['post', '/api/matches/{id}/predictions', fan, 'Predict the runs of an over', { body: S.Prediction, status: 201 }],
  ['get', '/api/matches/{id}/predictions', fan, 'Your picks for this match'],
  ['get', '/api/matches/{id}/chat', anyone, 'Chat, newest page first', { query: S.Before }],
  ['post', '/api/matches/{id}/chat', fan, 'Post a message (5 per 10s; 422 if abusive)', { body: S.ChatMessage, status: 201 }],
  ['put', '/api/matches/{id}/chat/{messageId}/reactions', fan, 'React to a message', { body: S.Reaction }],
  ['post', '/api/matches/{id}/chat/{messageId}/report', fan, 'Report a message', { body: S.Report, status: 201 }],
  ['delete', '/api/matches/{id}/chat/{messageId}', mod, 'Remove a message'],
  ['post', '/api/matches/{id}/ask', anyone, 'Ask about the match; answers come only from its data', { body: S.Question }],
  ['get', '/api/matches/{id}/push-key', anyone, 'The key browsers subscribe with'],
  ['post', '/api/matches/{id}/push', anyone, 'Subscribe to alerts', { body: S.Subscription, status: 201 }],
  ['post', '/api/matches/{id}/push/preferences', anyone, 'Read your alert choices', { body: S.SubscriptionProof }],
  ['delete', '/api/matches/{id}/push', anyone, 'Unsubscribe', { body: S.SubscriptionProof }],
  ['post', '/api/matches/{id}/simulate', admin, 'Bowl balls now', { body: S.Simulate }],
  ['post', '/api/matches/{id}/events', admin, 'Enter a ball or other event by hand', { body: S.Entry }],
  ['post', '/api/matches/{id}/corrections', admin, 'Put an earlier entry right, or undo it', { body: S.Correction }],

  ['get', '/api/moderation/reports', mod, 'Reported messages'],
  ['post', '/api/moderation/reports/{messageId}/dismiss', mod, 'Dismiss the reports on a message'],
  ['post', '/api/moderation/users/{userId}/mute', mod, 'Stop someone posting for a while', { body: S.Mute }],
  ['delete', '/api/moderation/users/{userId}/mute', mod, 'Unmute'],
  ['post', '/api/moderation/users/{userId}/ban', mod, 'Ban a fan for up to a week', { body: S.ModeratorBan }],
  ['delete', '/api/moderation/users/{userId}/ban', mod, 'Lift a short ban'],
  ['put', '/api/moderation/matches/{matchId}/slow', mod, 'Slow mode', { body: S.SlowMode }],

  ['get', '/api/admin/users', admin, 'Find users', { query: S.UsersQuery }],
  ['post', '/api/admin/users/{userId}/role', admin, 'Change a role', { body: S.Role }],
  ['post', '/api/admin/users/{userId}/ban', admin, 'Ban, for hours or until lifted', { body: S.AdminBan }],
  ['delete', '/api/admin/users/{userId}/ban', admin, 'Lift a ban'],
  ['post', '/api/admin/teams', admin, 'Add a team', { body: S.Team }],
  ['post', '/api/admin/players', admin, 'Add a player', { body: S.PlayerName }],
  ['post', '/api/admin/tournaments', admin, 'Add a tournament', { body: S.Tournament }],
  ['post', '/api/admin/matches', admin, 'Schedule a match', { body: S.NewMatch }],
  ['patch', '/api/admin/matches/{matchId}', admin, 'Start or abandon a match', { body: S.MatchAction }],
  ['get', '/api/admin/jobs', admin, 'The job queue and what was given up on'],
  ['post', '/api/admin/jobs/{jobId}/retry', admin, 'Retry a dead job'],
  ['delete', '/api/admin/jobs/{jobId}', admin, 'Discard a dead job'],
  ['get', '/api/admin/ai', admin, 'AI calls today, caps and circuit breakers'],
  ['get', '/api/admin/audit', admin, 'What staff have done', { query: S.Before }],
];

const jsonSchema = (schema) => {
  const { $schema, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  return rest;
};

const ERROR = {
  description: 'An error',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};

/** @param {{ title: string }} info */
export function describeApi({ title }) {
  /** @type {Record<string, any>} */
  const paths = {};
  for (const [method, path, who, summary, { body, query, status = 200 } = {}] of ROUTES) {
    const parameters = [
      ...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      ...(query ? Object.entries(jsonSchema(query).properties ?? {}).map(([name, schema]) => ({ name, in: 'query', required: false, schema })) : []),
    ];
    (paths[path] ??= {})[method] = {
      summary,
      description: `For: ${who}.`,
      ...(who !== anyone && { security: [{ bearer: [] }] }),
      ...(parameters.length && { parameters }),
      ...(body && { requestBody: { required: true, content: { 'application/json': { schema: jsonSchema(body) } } } }),
      responses: { [status]: { description: 'Done' }, default: ERROR },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title,
      version: '1.0.0',
      description: 'Live balls arrive on a WebSocket, not described by OpenAPI: `/ws?matchId=<id>&since=<seq>`. '
        + 'Each ball is a JSON message with `"type":"ball"` and an increasing `seq`. No login is needed to watch.',
    },
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error', 'code'],
          properties: { error: { type: 'string' }, code: { type: 'string' }, vars: { type: 'object' } },
        },
      },
    },
    paths,
  };
}
