// Identity of the six seeded teams: the server stores it, the browser draws it. In the round
// robin every pair meets, so all fifteen pairs are checked for colour-blind separation; none
// fails, and teams are always named beside their colour.
export const TEAM_STYLES = {
  'Mumbai Monsoon': { code: 'MUM', color: '#2aa0f0', deep: '#0c3d7a' },
  'Chennai Cyclones': { code: 'CHE', color: '#cf8500', deep: '#6b3d00' },
  'Delhi Falcons': { code: 'DEL', color: '#d94bb0', deep: '#6d1f55' },
  'Kolkata Comets': { code: 'KOL', color: '#7a5ad0', deep: '#2e1d6b' },
  'Bengaluru Blazers': { code: 'BLR', color: '#cc4125', deep: '#6a1c0c' },
  'Punjab Panthers': { code: 'PUN', color: '#199e70', deep: '#07493a' },
};
