// Drafts, for a lawyer to check before anyone relies on them. They describe what the code does
// today: change them when it changes. Kept in English; a translation of a draft could mislead.
import { BRAND, SITE_NAME } from '../../shared/brand.js';

/** Things only the operator can fill in. */
const OPERATOR = '[name and address of the operator]';
const CONTACT = '[contact email]';

/** Each page: [heading, ...paragraphs]. A paragraph that is an array is a list. */
export const PRIVACY = [
  ['Who runs this', `${SITE_NAME} is run by ${OPERATOR}. Questions and requests: ${CONTACT}.`],
  ['What we keep when you have an account', [
    'Your email address, display name and role.',
    'A one-way hash of your password. The password itself is never stored.',
    'Your sign-ins: when each began and was last used, and the browser’s description of itself.',
    'What you do here: predictions, points, chat messages, reactions, reports, people you block and leagues you join.',
  ], 'A chat message that is removed, by you or a moderator, is hidden from everyone but stays stored so that reports can be looked at. Deleting your account deletes it.'],
  ['Alerts', 'If you turn on notifications we keep the address and keys your browser gives for them, the matches, teams and events you chose, your quiet hours, time zone and language. Turning alerts off deletes this.'],
  ['Watching without an account', 'You can watch without signing up. Your network address is used for a short while to stop abuse (rate limits) and is not stored in the database or written to logs.'],
  ['On your device', 'A cookie that keeps you signed in while the site is open (it cannot be read by scripts), your language, a note that you have signed in here before, whether you dismissed the install prompt, and a copy of the latest score so the page works without a connection. There are no advertising or tracking cookies and no analytics.'],
  ['Who else receives data', [
    'An AI provider (Groq, or a second provider if one is configured) receives chat messages to check them for abuse, and questions typed into “Ask the match” that the app cannot read itself. It does not receive your email or name.',
    'An email provider (Brevo), if configured, receives your email address to send confirmation and password reset links.',
    'Your browser’s push service (run by Google, Mozilla, Apple or Microsoft) carries notifications.',
    'The hosting and database providers store and serve the app.',
    'An error tracking service, if configured, receives technical error reports with personal details removed.',
  ]],
  ['How long', 'Account data is kept until you delete the account. The ball-by-ball record of the demo match is deleted after about a day; results and scorecards of the fictional teams are kept. When staff act on an account, a record of the action keeps the account’s number, also after it is deleted. Backups may hold data for longer.'],
  ['Your choices', 'In your profile you can change your name and password, download everything held about you, and delete your account. For anything else, including correcting data or complaining, write to the address above.'],
  ['Children', 'This service is not meant for children under [age]. [How this is checked, and what happens if a child has signed up.]'],
];

export const TERMS = [
  ['What this is', `${SITE_NAME} shows live scores of a cricket competition between fictional teams, with predictions, chat and answers generated partly by AI. It is run by ${OPERATOR}.`],
  ['Points are only points', 'Predictions earn points for leaderboards. They have no money value. Nothing can be bought, won or exchanged, and the service must not be used for betting.'],
  ['Your account', 'Give your own email address, keep your password to yourself, and tell us if someone else has used your account. You may delete it at any time.'],
  ['In chat and names', [
    'No abuse, harassment, threats, hate speech or sexual content.',
    'No spam, advertising or other people’s personal information.',
    'No attempts to break the service or get around its limits.',
  ], 'Messages are checked automatically and by moderators. We may remove content, mute or ban accounts that break these rules.'],
  ['AI and estimates', 'Commentary, summaries and answers may be produced by software and can be wrong. The win estimate is a simple calculation, not a forecast. Do not rely on any of it for decisions.'],
  ['No promises', 'The service is provided as it is, may change or stop, and may be unavailable at times. [Limits of liability, as a lawyer advises.]'],
  ['Law', `These terms are governed by the law of [place]. The name “${BRAND.name}” and this software belong to the operator.`],
];
