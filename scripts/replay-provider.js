// Feeds a local file of provider deliveries into a started match:
//   DATABASE_URL=... node scripts/replay-provider.js <matchId> <file.json>
import { readFile } from 'node:fs/promises';
import { closePools } from '../server/src/db/pool.js';
import { loadTemplates } from '../server/src/ai/commentary.js';
import { record } from '../server/src/sim/writer.js';
import { stopBus } from '../server/src/realtime/bus.js';
import { prepare } from '../server/src/sources/manual.js';
import { toEntry } from '../server/src/sources/provider.js';

const [matchId, file] = process.argv.slice(2);
if (!matchId || !file) {
  console.error('usage: node scripts/replay-provider.js <matchId> <file.json>');
  process.exit(1);
}

await loadTemplates();
const { deliveries } = JSON.parse(await readFile(file, 'utf8'));
for (const delivery of deliveries) {
  await record(matchId, ({ match }) => prepare(toEntry(delivery), {
    state: match.state, run: 1, teams: match.teams, squads: match.squads, maxOvers: match.maxOvers,
  }));
}
console.log(`replayed ${deliveries.length} deliveries into ${matchId}`);
await stopBus();
await closePools();
