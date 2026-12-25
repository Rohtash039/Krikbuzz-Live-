// What to do for a client that reads slower than we send. Balls are never skipped, since a gap
// would corrupt the client's scorecard: a client that cannot keep up is dropped instead, and
// catches up when it reconnects.
export function sender({ shedBytes, slowBytes, slowMs, hardBytes, onDrop = () => {} }) {
  /** `extra` marks what can be skipped: chat and leaderboard updates. */
  return function send(ws, data, extra = false, now = Date.now()) {
    if (ws.readyState !== ws.OPEN) return;
    const queued = ws.bufferedAmount;
    // Behind for a moment is normal (a long replay on a phone); behind for this long is not.
    if (queued > slowBytes) ws.slowSince ??= now;
    else ws.slowSince = null;
    if (queued > hardBytes || (ws.slowSince !== null && now - ws.slowSince > slowMs)) {
      onDrop();
      ws.terminate();
    }
    else if (!extra || queued <= shedBytes) ws.send(data);
  };
}
