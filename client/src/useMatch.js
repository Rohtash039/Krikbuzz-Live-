// Snapshot over HTTP, then a socket from that sequence number. On any drop the socket
// reconnects with the last seq it saw, so no ball is ever skipped.
import { useCallback, useEffect, useState } from 'react';
import { applyBall } from '../../shared/scorecard.js';
import { MATCH, matchApi } from './api.js';

const FEED = 320; // a whole T20 match
const SAVED_BALLS = 60;
const CHAT = 100;
const SAVED = 'last-match';

const save = (state, balls) => {
  try { localStorage.setItem(SAVED, JSON.stringify({ state, balls: balls.slice(-SAVED_BALLS) })); } catch { /* storage full or blocked */ }
};
const restore = () => {
  try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; }
};

export function useMatch() {
  const [data, setData] = useState({
    state: null, balls: [], chat: [], leaderboard: [], summaries: [], lastResult: null,
    liveFrom: Infinity, // balls after this seq arrived live, so they may animate
  });
  const [status, setStatus] = useState('loading'); // loading | live | reconnecting | error
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let socket;
    let timer;
    let closed = false;
    let lastSeq = 0;
    let state = null;
    let delay = 500;

    const patch = (change) => !closed && setData((d) => ({ ...d, ...change(d) }));

    async function snapshot() {
      const snap = await matchApi('/scorecard');
      state = snap.state;
      lastSeq = snap.lastSeq;
      save(state, snap.recentBalls);
      patch(() => ({ state, balls: snap.recentBalls, lastResult: snap.lastResult ?? null }));
    }

    function extras() {
      matchApi('/chat').then(({ messages }) => patch(() => ({ chat: messages }))).catch(() => {});
      matchApi('/leaderboard').then(({ leaderboard }) => patch(() => ({ leaderboard }))).catch(() => {});
      matchApi('/summaries').then(({ summaries }) => patch(() => ({ summaries }))).catch(() => {});
    }

    function onMessage(msg) {
      if (msg.type === 'ball') {
        if (msg.seq <= lastSeq) return;
        lastSeq = msg.seq;
        const finished = state && msg.run !== state.run ? state.result : null;
        state = applyBall(state && structuredClone(state), msg);
        const next = state;
        patch((d) => {
          const balls = [...d.balls, msg].slice(-FEED);
          save(next, balls);
          return { state: next, balls, lastResult: finished ?? d.lastResult };
        });
      } else if (msg.type === 'ready') {
        // The server is behind us (its data was reset): start over.
        if (msg.lastSeq < lastSeq) snapshot().catch(() => {});
        const from = lastSeq;
        patch(() => ({ liveFrom: from }));
      } else if (msg.type === 'commentary') {
        patch((d) => ({ balls: d.balls.map((b) => (b.seq === msg.ballSeq ? { ...b, commentary: msg.text, commentarySource: msg.source ?? 'ai_live' } : b)) }));
      } else if (msg.type === 'chat') {
        patch((d) => (d.chat.some((m) => m.id === msg.id) ? {} : { chat: [...d.chat, msg].slice(-CHAT) }));
      } else if (msg.type === 'chat_removed') {
        patch((d) => ({ chat: d.chat.filter((m) => m.id !== msg.id) }));
      } else if (msg.type === 'leaderboard') {
        patch(() => ({ leaderboard: msg.leaderboard }));
      } else if (msg.type === 'summary') {
        patch((d) => ({
          summaries: [msg, ...d.summaries.filter((s) => s.run !== msg.run || s.innings !== msg.innings)].slice(0, 4),
        }));
      }
    }

    function connect() {
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${location.host}/ws?matchId=${MATCH}&since=${lastSeq}`);
      socket.onopen = () => {
        delay = 500;
        setStatus('live');
        extras();
      };
      socket.onmessage = (event) => onMessage(JSON.parse(event.data));
      socket.onclose = () => {
        if (closed) return;
        setStatus('reconnecting');
        patch(() => ({ liveFrom: Infinity })); // replayed balls must not animate
        timer = setTimeout(connect, delay + Math.random() * 500);
        delay = Math.min(delay * 2, 8000);
      };
    }

    async function start() {
      try {
        await snapshot();
        connect();
      } catch {
        if (closed) return;
        const saved = restore();
        if (saved) patch(() => saved);
        extras(); // served from the offline cache when there is no network
        setStatus('error');
        timer = setTimeout(start, 5000);
      }
    }

    // A phone that regains signal should not wait out the backoff.
    const online = () => {
      if (socket && socket.readyState === WebSocket.CLOSED) {
        clearTimeout(timer);
        connect();
      }
    };
    const offline = () => socket?.close();
    addEventListener('online', online);
    addEventListener('offline', offline);
    start();

    return () => {
      closed = true;
      clearTimeout(timer);
      removeEventListener('online', online);
      removeEventListener('offline', offline);
      socket?.close();
    };
  }, [attempt]);

  const addChat = useCallback((message) => setData((d) =>
    (d.chat.some((m) => m.id === message.id) ? d : { ...d, chat: [...d.chat, message].slice(-CHAT) })), []);

  return { ...data, status, retry: () => { setStatus('loading'); setAttempt((n) => n + 1); }, addChat };
}
