// Snapshot over HTTP, then a socket from that sequence number. On any drop the socket
// reconnects with the last seq it saw, so no ball is ever skipped. Only a match that is
// being played gets a socket.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { applyEvent, outcomeOf } from '../../shared/scorecard.js';
import { useMatchApi } from './lib/match.js';

const FEED = 320; // a whole T20 match
const SAVED_BALLS = 60;
const CHAT = 100;
const PLAYING = ['live', 'innings_break', 'upcoming', 'scheduled'];
// Entries a scorer makes between deliveries; they share the balls' sequence.
const EVENTS = new Set(['over_start', 'retire', 'penalty', 'revise', 'status']);

export function useMatch(id) {
  const matchApi = useMatchApi(id);
  const [data, setData] = useState({
    match: null, state: null, balls: [], chat: [], leaderboard: [], summaries: [], lastOutcome: null,
    liveFrom: Infinity, // balls after this seq arrived live, so they may animate
    moreChat: false, slowSeconds: 0, older: 0, // chat history beyond the live window
    receivedAt: null, // when data last arrived, shown while there is no connection
  });
  const [status, setStatus] = useState('loading'); // loading | live | reconnecting | error | finished | missing
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const SAVED = `match:${id}`;
    const save = (match, state, balls) => {
      try {
        localStorage.setItem(SAVED, JSON.stringify({ match, state, balls: balls.slice(-SAVED_BALLS), receivedAt: Date.now() }));
      } catch { /* storage full or blocked */ }
    };
    const restore = () => {
      try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; }
    };
    let socket;
    let timer;
    let closed = false;
    let lastSeq = 0;
    let seen = 0; // the newest entry the socket has delivered
    let state = null;
    let match = null;
    let delay = 1000;
    let steady; // set while a connection has yet to prove it will last
    let connected = false;
    let catchingUp; // the timer for that request
    let receivedAt = null;

    const patch = (change) => !closed && setData((d) => ({ ...d, ...change(d) }));

    async function snapshot() {
      const snap = await matchApi('/scorecard');
      ({ state, match } = snap);
      lastSeq = snap.lastSeq;
      receivedAt = Date.now();
      save(match, state, snap.recentBalls);
      patch(() => ({ match, state, balls: snap.recentBalls, lastOutcome: snap.lastOutcome ?? null }));
    }

    // Entries can arrive while a snapshot is on its way; take another if it is behind them.
    async function resync() {
      for (let attempt = 0; attempt < 3; attempt++) {
        await snapshot();
        if (lastSeq >= seen) return;
      }
    }

    const playing = () => PLAYING.includes(match.status);

    function extras() {
      matchApi('/summaries').then(({ summaries }) => patch(() => ({ summaries }))).catch(() => {});
      if (!playing()) return;
      matchApi('/chat').then(({ messages, more, slowSeconds }) => patch(() => ({ chat: messages, moreChat: more, slowSeconds, older: 0 }))).catch(() => {});
      matchApi('/leaderboard').then(({ leaderboard }) => patch(() => ({ leaderboard }))).catch(() => {});
    }

    // After a drop, one request brings back what the socket would have pushed meanwhile.
    function catchUp() {
      matchApi('/catch-up')
        .then(({ summaries, leaderboard, messages, more, slowSeconds }) => patch(() => (
          { summaries, leaderboard, chat: messages, moreChat: more, slowSeconds, older: 0 })))
        .catch(() => {});
    }

    function onEvent(msg) {
      if (msg.seq <= lastSeq) return;
      lastSeq = msg.seq;
      seen = Math.max(seen, msg.seq);
      // A correction changes what came before it, so ask for the match as it now stands.
      if (msg.type === 'correction') return resync().then(extras).catch(() => {});
      const finished = state && msg.run !== state.run ? outcomeOf(state) : null;
      state = applyEvent(state && structuredClone(state), msg);
      const next = state;
      return patch((d) => {
        const balls = msg.type === 'ball' ? [...d.balls, msg].slice(-FEED) : d.balls;
        save(match, next, balls);
        return { state: next, balls, lastOutcome: finished ?? d.lastOutcome };
      });
    }

    function onMessage(msg) {
      if (msg.type === 'ball' || msg.type === 'correction' || EVENTS.has(msg.type)) {
        onEvent(msg);
      } else if (msg.type === 'snapshot') {
        // Too far behind to be sent ball by ball: here is the match as it stands.
        ({ state, match } = msg);
        lastSeq = msg.lastSeq;
        save(match, state, msg.recentBalls);
        patch(() => ({ match, state, balls: msg.recentBalls, lastOutcome: msg.lastOutcome ?? null }));
      } else if (msg.type === 'ready') {
        // The server is behind us (its data was reset): start over.
        if (msg.lastSeq < lastSeq) snapshot().catch(() => {});
        const from = lastSeq;
        patch(() => ({ liveFrom: from }));
      } else if (msg.type === 'commentary') {
        patch((d) => ({ balls: d.balls.map((b) => (b.seq === msg.ballSeq ? { ...b, commentary: msg.text, commentarySource: msg.source ?? 'ai_live' } : b)) }));
      } else if (msg.type === 'chat' || msg.type === 'chat_batch') {
        patch((d) => {
          const fresh = (msg.messages ?? [msg]).filter((line) => !d.chat.some((m) => m.id === line.id));
          return fresh.length ? { chat: [...d.chat, ...fresh].slice(-(CHAT + d.older)) } : {};
        });
      } else if (msg.type === 'chat_removed') {
        // Quotes of a removed message go with it.
        patch((d) => ({ chat: d.chat.filter((m) => m.id !== msg.id).map((m) => (m.replyTo?.id === msg.id ? { ...m, replyTo: null } : m)) }));
      } else if (msg.type === 'chat_reaction') {
        patch((d) => ({ chat: d.chat.map((m) => (m.id === msg.id ? { ...m, reactions: msg.reactions } : m)) }));
      } else if (msg.type === 'chat_settings') {
        patch(() => ({ slowSeconds: msg.slowSeconds }));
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
      socket = new WebSocket(`${scheme}://${location.host}/ws?matchId=${id}&since=${lastSeq}&v=2${connected ? '&r=1' : ''}`); // r: this is a reconnect
      socket.onopen = () => {
        // Only a connection that lasts clears the back-off.
        steady = setTimeout(() => { delay = 1000; }, 10_000);
        setStatus('live');
        // After an outage everyone is back at once, so they do not all ask in the same second.
        if (connected) catchingUp = setTimeout(catchUp, Math.random() * 3000);
        else extras();
        connected = true;
      };
      socket.onmessage = (event) => {
        receivedAt = Date.now();
        onMessage(JSON.parse(event.data));
      };
      socket.onclose = () => {
        if (closed) return;
        clearTimeout(steady);
        clearTimeout(catchingUp);
        setStatus('reconnecting');
        patch(() => ({ liveFrom: Infinity, receivedAt })); // replayed balls must not animate
        timer = setTimeout(connect, 250 + Math.random() * delay); // spread out, not in step
        delay = Math.min(delay * 2, 15_000);
      };
    }

    async function start() {
      try {
        await snapshot();
        if (closed) return;
        if (playing()) connect();
        else {
          setStatus('finished');
          extras();
        }
      } catch (e) {
        if (closed) return;
        if (e.status === 404) {
          setStatus('missing');
          return;
        }
        const saved = restore();
        if (saved) {
          match = saved.match;
          patch(() => saved);
          if (match) extras(); // served from the offline cache when there is no network
        }
        setStatus('error');
        timer = setTimeout(start, 3000 + Math.random() * 4000);
      }
    }

    // A phone that regains signal should not wait out the backoff.
    const online = () => {
      if (socket && socket.readyState === WebSocket.CLOSED) {
        clearTimeout(timer);
        connect();
      }
    };
    // Said at once: closing a socket with no network can hang for a long time.
    const offline = () => {
      if (!socket) return;
      setStatus('reconnecting');
      patch(() => ({ liveFrom: Infinity, receivedAt }));
      socket.close();
    };
    addEventListener('online', online);
    addEventListener('offline', offline);
    start();

    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(steady);
      clearTimeout(catchingUp);
      removeEventListener('online', online);
      removeEventListener('offline', offline);
      socket?.close();
    };
  }, [id, matchApi, attempt]);

  const addChat = useCallback((message) => setData((d) =>
    (d.chat.some((m) => m.id === message.id) ? d : { ...d, chat: [...d.chat, message].slice(-(CHAT + d.older)) })), []);
  const changeChat = useCallback((messageId, change) => setData((d) =>
    ({ ...d, chat: d.chat.map((m) => (m.id === messageId ? { ...m, ...change } : m)) })), []);
  // Each match has its own chat. Lines from the one before are dropped from view as soon as the
  // next begins, without waiting for the history to be asked for again.
  const run = data.state?.run;
  const chat = useMemo(() => (run === undefined ? data.chat : data.chat.filter((m) => m.run === run)), [data.chat, run]);
  const oldest = chat[0]?.id;
  const olderChat = useCallback(async () => {
    const before = oldest;
    if (!before) return;
    const page = await matchApi(`/chat?before=${before}`);
    setData((d) => ({ ...d, chat: [...page.messages, ...d.chat], moreChat: page.more, older: d.older + page.messages.length }));
  }, [oldest, matchApi]);

  return {
    ...data, chat, moreChat: data.moreChat && chat.length === data.chat.length, status, retry: () => { setStatus('loading'); setAttempt((n) => n + 1); }, addChat, changeChat, olderChat,
  };
}
