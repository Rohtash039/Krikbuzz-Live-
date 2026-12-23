// Visual identity for teams: colours from the shared list, an icon for each of the seeded six.
import { Waves, Tornado, Bird, Orbit, Flame, PawPrint, Shield } from 'lucide-react';
import { TEAM_STYLES } from '../../../shared/teams.js';

const ICONS = {
  'Mumbai Monsoon': Waves, 'Chennai Cyclones': Tornado, 'Delhi Falcons': Bird,
  'Kolkata Comets': Orbit, 'Bengaluru Blazers': Flame, 'Punjab Panthers': PawPrint,
};
const TEAMS = Object.fromEntries(Object.entries(TEAM_STYLES).map(([name, style]) => [name, { ...style, Icon: ICONS[name] }]));

/** Teams an admin added, with the colours they chose. */
export function registerTeams(list) {
  for (const { name, code, color, deep } of list) TEAMS[name] ??= { code, color, deep, Icon: Shield };
}

export const team = (name) => ({
  name,
  ...(TEAMS[name] ?? { code: name?.slice(0, 3).toUpperCase() ?? '—', color: '#8891a7', deep: '#2a3042', Icon: Shield }),
});
