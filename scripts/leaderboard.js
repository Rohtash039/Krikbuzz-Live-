// Checks the stored leaderboard totals against a fresh count of the picks, or adds them up again.
//   npm run leaderboard:verify
//   npm run leaderboard:rebuild
import { closePools } from '../server/src/db/pool.js';
import { rebuild, verify } from '../server/src/core/totals.js';

const command = process.argv[2];
try {
  if (command === 'rebuild') console.log(`rebuilt the totals of ${await rebuild()} fans`);
  else if (command !== 'verify') throw new Error('say "verify" or "rebuild"');
  const wrong = await verify();
  if (!wrong.length) console.log('totals match the picks');
  else {
    console.log('totals that differ (first 100), as [points, exact, picks]:');
    console.table(wrong);
    process.exitCode = 1;
  }
} finally {
  await closePools();
}
