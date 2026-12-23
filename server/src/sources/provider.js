// Stub for a licensed data provider. It reads deliveries from a local file and turns them
// into scorer entries, so they pass the same checks and take the same write path. It makes
// no network calls; a real adapter would replace toEntry() and the reading of the file.
export function toEntry(delivery) {
  const { batter, partner, bowler, batRuns, extra, out } = delivery;
  return {
    type: 'ball',
    ...(batter && { striker: batter }),
    ...(partner && { nonStriker: partner }),
    ...(bowler && { bowler }),
    runs: extra ? extra.runs : batRuns ?? 0,
    extraType: extra?.type ?? null,
    ...(out && { wicket: { kind: out.kind, playerOut: out.player, fielder: out.fielder } }),
  };
}
