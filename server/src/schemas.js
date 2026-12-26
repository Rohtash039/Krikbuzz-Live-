// The shape of everything that comes in, in one place: the routes check against these, and the
// API description (openapi.js) is generated from them. They check shape only; rules that need
// the match or the database stay with the code that knows them.
//
// The messages and leniency are part of the contract (tests/integration/validation.test.js):
// numbers may arrive as strings where they always could, and unknown fields are ignored.
import * as z from 'zod';
import { HttpError } from './http.js';
import { BUCKETS } from '../../shared/buckets.js';

/**
 * The checked values, or a 400 with the first problem's message. Anything that is not an object
 * counts as an empty one, so a missing body is answered like an empty form.
 *
 * @template {z.ZodType} S
 * @param {S} schema
 * @param {unknown} input a body or a query
 * @returns {z.output<S>}
 */
export function check(schema, input) {
  const result = schema.safeParse(input && typeof input === 'object' && !Array.isArray(input) ? input : {});
  if (!result.success) throw new HttpError(400, result.error.issues[0].message);
  return result.data;
}

const text = (message, max, min = 1) => z.string({ error: message }).trim().min(min, message).max(max, message);
const oneOf = (values, message) => z.enum(values, { error: message });
/** A whole number that must arrive as a number. */
const whole = (message, min = -Infinity, max = Infinity) => z.number({ error: message })
  .refine((n) => Number.isInteger(n) && n >= min && n <= max, message)
  .meta({ type: 'integer', ...(Number.isFinite(min) && { minimum: min }), ...(Number.isFinite(max) && { maximum: max }) });
/** One that may also arrive as a string, as in an address or a lenient body. */
const lenient = (message, min, max = Infinity) => z.coerce.number({ error: message })
  .refine((n) => Number.isInteger(n) && n >= min && n <= max, message)
  .meta({ type: 'integer', minimum: min, ...(Number.isFinite(max) && { maximum: max }) });
const anything = (type, description) => z.unknown().optional().meta({ type, description });
/** Given to Date as it is, so whatever parsed before still parses. */
const date = (message, empty) => z.unknown().optional()
  .refine((v) => empty(v) || !Number.isNaN(Date.parse(/** @type {string} */ (v))), message)
  .meta({ type: 'string', format: 'date-time' });

// ---------------------------------------------------------------- ids and lists

/** A database id, from an address or a body. */
export const Id = z.coerce.number().refine((n) => Number.isInteger(n) && n >= 1 && n <= 2_147_483_647)
  .meta({ type: 'integer', minimum: 1 });

export const Before = z.object({ before: Id.optional() });
export const MatchesQuery = z.object({ before: date('before is not a date', (v) => !v) });
export const BallsQuery = z.object({
  since: lenient('since must be a non-negative integer', 0).optional(),
  limit: lenient('limit must be from 1 to 1000', 1, 1000).optional(),
});
export const PERIODS = ['match', 'week', 'all'];
export const PeriodQuery = z.object({ period: oneOf(PERIODS, 'period must be match, week or all').optional() });

// ---------------------------------------------------------------- accounts

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const badEmail = 'A valid email is required';
const email = z.string({ error: badEmail }).trim().toLowerCase().max(200, badEmail).regex(EMAIL, badEmail);
const shortPassword = 'Password must be at least 6 characters';
const newPassword = z.string({ error: shortPassword }).min(6, shortPassword).max(200, shortPassword);
const name = text('Name is required (up to 40 characters)', 40);

export const Signup = z.object({ email, password: newPassword, name });
export const Login = z.object({
  email,
  password: z.string({ error: 'Password is required' }).min(1, 'Password is required').max(200, 'Password is required'),
});
export const Forgot = z.object({ email });
export const Reset = z.object({ password: newPassword, token: anything('string', 'from the emailed link') });
export const ChangePassword = z.object({ newPassword, currentPassword: anything('string') });
export const Verify = z.object({ token: anything('string', 'from the emailed link') });
export const Rename = z.object({ name });
export const DeleteAccount = z.object({ password: anything('string'), confirmEmail: anything('string') });
export const Block = z.object({ userId: anything('integer') });

// ---------------------------------------------------------------- playing along

export const Prediction = z.object({
  bucket: oneOf(BUCKETS, `bucket must be one of ${BUCKETS.join(', ')}`),
  innings: lenient('innings must be 1 or 2', 1),
  over: lenient('over must be between 1 and 20', 1),
  run: anything('integer', 'which match of the looping demo; from openPrediction'),
});
export const ChatMessage = z.object({
  text: text('Message must be 1-300 characters', 300),
  replyTo: anything('integer', 'the message replied to'),
});
export const REACTIONS = ['like', 'love', 'laugh', 'wow', 'fire', 'clap'];
export const Reaction = z.object({ reaction: oneOf(REACTIONS, 'Unknown reaction'), on: anything('boolean', 'false takes it back') });
export const REPORT_REASONS = ['spam', 'abuse', 'other'];
export const Report = z.object({ reason: oneOf(REPORT_REASONS, 'Unknown reason') });
export const Question = z.object({ question: text('Question must be 1-300 characters', 300) });
export const LeagueName = z.object({ name: text('A league name needs 3 to 40 characters', 40, 3) });
export const InviteCode = z.object({ code: anything('string') });

// ---------------------------------------------------------------- alerts

export const EVENTS = ['wicket', 'break', 'result', 'start'];
const noKind = 'Choose at least one kind of alert';
const noTeam = 'Unknown team';
export const AlertChoices = z.object({
  events: z.array(oneOf(EVENTS, noKind), { error: noKind }).min(1, noKind).default(['wicket']),
  teams: z.array(whole(noTeam), { error: noTeam }).max(50, noTeam).default([]),
});
const badQuiet = 'Quiet hours need a start, an end and a time zone';
export const QuietHours = z.object({
  from: whole(badQuiet, 0, 1439),
  to: whole(badQuiet, 0, 1439),
  tz: z.string({ error: badQuiet }),
}, { error: badQuiet });
/** A browser's push subscription, plus what to tell it. */
export const Subscription = z.object({
  endpoint: z.string(),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
  events: AlertChoices.shape.events,
  teams: AlertChoices.shape.teams,
  followMatch: z.boolean().optional(),
  quiet: QuietHours.nullable().optional(),
  lang: z.enum(['en', 'hi']).optional(),
});
export const SubscriptionProof = Subscription.pick({ endpoint: true, keys: true });

// ---------------------------------------------------------------- scoring

const extras = ['wide', 'noball', 'bye', 'legbye'];
export const Simulate = z.object({
  count: z.coerce.number({ error: 'count must be 1-36' }).refine((n) => Number.isInteger(n) && n >= 1 && n <= 36, 'count must be 1-36')
    .nullish().meta({ type: 'integer', minimum: 1, maximum: 36 }),
  runs: z.literal([0, 1, 2, 3, 4, 6], { error: 'runs must be 0, 1, 2, 3, 4 or 6' }).nullish(),
  extraType: oneOf(extras, 'Unknown extraType').nullish(),
  wicket: anything('boolean'),
});
export const Expected = z.object({ expectedSeq: whole('expectedSeq is required') });
/** One entry typed by a scorer. The cricket rules are checked in sources/manual.js. */
export const Entry = z.looseObject({
  expectedSeq: Expected.shape.expectedSeq,
  type: z.enum(['ball', 'over_start', 'retire', 'penalty', 'revise', 'status']).optional(),
});
export const Correction = z.looseObject({
  expectedSeq: Expected.shape.expectedSeq,
  target: anything('integer', 'the seq of the entry to put right'),
  replacement: anything('object', 'the entry as it should have been, or null to take it back'),
});

// ---------------------------------------------------------------- staff

export const ROLES = ['fan', 'moderator', 'admin'];
export const Role = z.object({ role: oneOf(ROLES, `role must be one of ${ROLES.join(', ')}`) });
export const AdminBan = z.object({ hours: whole('hours must be a whole number from 1 to 87600', 1, 87_600).nullish() });
export const Team = z.object({
  name: text('name is required (up to 40 characters)', 40),
  code: text('code is required (up to 4 characters)', 4),
  color: z.string({ error: 'color must look like #1a2b3c' }).regex(/^#[0-9a-f]{6}$/i, 'color must look like #1a2b3c'),
});
export const PlayerName = z.object({ name: text('name is required (up to 40 characters)', 40), teamId: anything('integer') });
export const Tournament = z.object({ name: text('name is required (up to 60 characters)', 60) });
export const NewMatch = z.object({
  source: oneOf(['manual', 'provider', 'simulator'], 'Unknown source').default('manual'),
  maxOvers: whole('maxOvers must be 1 to 50', 1, 50).default(20),
  startsAt: date('startsAt is not a date', (v) => v === null || v === undefined),
  teamAId: anything('integer'),
  teamBId: anything('integer'),
  venue: anything('string', 'up to 80 characters'),
  tournamentId: anything('integer'),
});
export const Venue = z.object({ venue: text('venue is required (up to 80 characters)', 80) });
export const MatchAction = z.looseObject({
  action: oneOf(['start', 'abandon'], 'action must be "start" or "abandon"'),
  xiA: anything('array', 'eleven player ids, to start'),
  xiB: anything('array', 'eleven player ids, to start'),
  battingFirst: anything('integer', 'team id'),
});
export const MAX_MUTE_MINUTES = 7 * 24 * 60;
export const MAX_BAN_HOURS = 7 * 24;
export const Mute = z.object({ minutes: whole(`minutes must be from 1 to ${MAX_MUTE_MINUTES}`, 1, MAX_MUTE_MINUTES) });
export const ModeratorBan = z.object({ hours: whole(`hours must be from 1 to ${MAX_BAN_HOURS}`, 1, MAX_BAN_HOURS) });
export const SlowMode = z.object({ seconds: whole('seconds must be from 0 to 300', 0, 300) });
export const UsersQuery = z.object({ q: anything('string', 'part of a name or email'), before: Id.optional() });
