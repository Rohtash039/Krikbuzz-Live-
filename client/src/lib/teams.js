// Visual identity for the six fictional teams. Each fixture's two colours are checked for
// colour-blind separation and contrast against the chart surface.
import { Waves, Tornado, Bird, Orbit, Flame, PawPrint, Shield } from 'lucide-react';

const TEAMS = {
  'Mumbai Monsoon': { code: 'MUM', color: '#2b8fe8', deep: '#0c3d7a', Icon: Waves },
  'Chennai Cyclones': { code: 'CHE', color: '#cf8500', deep: '#6b3d00', Icon: Tornado },
  'Delhi Falcons': { code: 'DEL', color: '#e8486b', deep: '#7a1530', Icon: Bird },
  'Kolkata Comets': { code: 'KOL', color: '#8b6cf0', deep: '#35217a', Icon: Orbit },
  'Bengaluru Blazers': { code: 'BLR', color: '#e8662b', deep: '#7d2806', Icon: Flame },
  'Punjab Panthers': { code: 'PUN', color: '#10a88c', deep: '#05473b', Icon: PawPrint },
};

export const team = (name) => ({
  name,
  ...(TEAMS[name] ?? { code: name?.slice(0, 3).toUpperCase() ?? '—', color: '#8891a7', deep: '#2a3042', Icon: Shield }),
});
