import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, MessagesSquare, MoreHorizontal, Reply, Send, Trash2, X } from 'lucide-react';
import { api } from '../api.js';
import { useMatchApi } from '../lib/match.js';
import { locale, t } from '../i18n/index.js';
import { Avatar, Empty } from './ui.jsx';

const QUICK = ['chat.q1', 'chat.q2', 'chat.q3', 'chat.q4', 'chat.q5'];
const REACTIONS = { like: '👍', love: '❤️', laugh: '😂', wow: '😮', fire: '🔥', clap: '👏' };
const REASONS = ['spam', 'abuse', 'other'];
const clock = (date) => new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(date));

/** The people this fan has blocked. The socket is shared by all, so their messages are dropped here too. */
/** @returns {[Set<number>, (id: number) => void]} */
function useBlocked(session) {
  const [blocked, setBlocked] = useState(() => new Set());
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) {
      setBlocked(new Set());
      return;
    }
    api('/me/blocks').then(({ blocked }) => setBlocked(new Set(blocked.map((b) => b.userId))), () => {});
  }, [userId]);
  return [blocked, (id) => setBlocked((set) => new Set([...set, id]))];
}

/** What can be done with one message. */
function Actions({ message, own, onReply, onReact, onReport, onBlock, onDelete }) {
  const [reporting, setReporting] = useState(false);
  if (reporting) {
    return (
      <div className="msg-actions" role="group" aria-label={t('chat.reportAs')}>
        {REASONS.map((r) => <button key={r} type="button" onClick={() => onReport(r)}>{t(`reason.${r}`)}</button>)}
        <button type="button" onClick={() => setReporting(false)}>{t('common.cancel')}</button>
      </div>
    );
  }
  return (
    <div className="msg-actions">
      <button type="button" onClick={onReply}><Reply size={15} aria-hidden="true" /> {t('chat.reply')}</button>
      <span className="emoji" role="group" aria-label={t('chat.react')}>
        {Object.entries(REACTIONS).map(([key, emoji]) => (
          <button key={key} type="button" aria-label={t(`reaction.${key}`)} aria-pressed={message.mine?.includes(key) ?? false}
            onClick={() => onReact(key)}>{emoji}</button>
        ))}
      </span>
      {own ? <button type="button" onClick={onDelete}>{t('chat.delete')}</button> : (
        <>
          <button type="button" onClick={() => setReporting(true)}>{t('chat.report')}</button>
          <button type="button" onClick={onBlock}>{t('chat.block', { name: message.name })}</button>
        </>
      )}
    </div>
  );
}

const ANNOUNCE_MS = 5000;

/**
 * Says how many messages have arrived, at most every few seconds. Reading each one out, as a
 * log region does, would leave a screen reader user unable to do anything else in a busy match.
 */
function Arrivals({ messages, mine }) {
  const [said, setSaid] = useState('');
  const latest = useRef(null);
  latest.current = messages;
  const heard = useRef(null);
  useEffect(() => {
    heard.current ??= latest.current.at(-1)?.id ?? 0;
    let clearing;
    const timer = setInterval(() => {
      const fresh = latest.current.filter((m) => m.id > heard.current && m.userId !== mine);
      if (!fresh.length) return;
      heard.current = latest.current.at(-1).id;
      setSaid(t('chat.arrived', { count: fresh.length }));
      clearing = setTimeout(() => setSaid(''), 2000); // so the same words are spoken again next time
    }, ANNOUNCE_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(clearing);
    };
  }, [mine]);
  return <p className="sr-only" role="status">{said}</p>;
}

export function Chat({ messages: all, run, more, slowSeconds, session, onLogin, onSent, onOlder, onChange }) {
  const matchApi = useMatchApi();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [unread, setUnread] = useState(false);
  const [open, setOpen] = useState(null); // the message whose actions are showing
  const [replying, setReplying] = useState(null);
  const [blocked, block] = useBlocked(session);
  const staff = ['moderator', 'admin'].includes(session?.user.role);
  const messages = useMemo(() => all.filter((m) => !blocked.has(m.userId)), [all, blocked]);
  const list = useRef(null);
  const pinned = useRef(true); // the reader is at the bottom, so follow new messages
  const fromEnd = useRef(null); // where to stay while older messages are added above
  const newest = useRef(null);

  const toBottom = () => {
    list.current.scrollTop = list.current.scrollHeight;
    pinned.current = true;
    setUnread(false);
  };

  // A new match: nothing picked out in the last one's chat carries over. A half-typed line stays.
  useLayoutEffect(() => {
    setReplying(null);
    setOpen(null);
    setUnread(false);
    pinned.current = true;
  }, [run]);

  useLayoutEffect(() => {
    const last = messages.at(-1)?.id;
    if (fromEnd.current !== null) {
      list.current.scrollTop = list.current.scrollHeight - fromEnd.current;
      fromEnd.current = null;
    } else if (pinned.current) toBottom();
    else if (last !== newest.current) setUnread(true);
    newest.current = last;
  }, [messages]);

  // The list shrinks when an error or the keyboard appears; keep the newest message in view.
  useEffect(() => {
    const observer = new ResizeObserver(() => pinned.current && toBottom());
    observer.observe(list.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!wait) return undefined;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function onScroll() {
    const el = list.current;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (pinned.current) setUnread(false);
  }

  /** Runs one action, showing what went wrong. */
  async function act(work) {
    setError('');
    setNote('');
    try {
      await work();
    } catch (e) {
      setError(e.message);
    }
  }

  async function send(value) {
    if (!session) return onLogin();
    if (!value.trim() || busy || wait) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      const { message } = await matchApi('/chat', { body: { text: value, ...(replying && { replyTo: replying.id }) } });
      pinned.current = true;
      onSent(message);
      setText('');
      setReplying(null);
    } catch (e) {
      setError(e.message);
      if (e.status === 429) setWait(5);
    } finally {
      setBusy(false);
    }
  }

  const react = (message, reaction) => act(async () => {
    const on = !message.mine?.includes(reaction);
    const { reactions } = await matchApi(`/chat/${message.id}/reactions`, { method: 'PUT', body: { reaction, on } });
    const mine = (message.mine ?? []).filter((r) => r !== reaction);
    onChange(message.id, { reactions, mine: on ? [...mine, reaction] : mine });
    setOpen(null);
  });

  const older = () => act(async () => {
    fromEnd.current = list.current.scrollHeight - list.current.scrollTop;
    pinned.current = false;
    await onOlder();
  });

  return (
    <div className="chat">
      {slowSeconds > 0 && <p className="slow" role="status">{t('chat.slow', { seconds: slowSeconds })}</p>}
      <Arrivals messages={messages} mine={session?.user.id} />
      <div className="chat-scroll">
        <ul ref={list} className="messages" aria-label={t('chat.list')} tabIndex={0} onScroll={onScroll}>
          {more && <li><button type="button" className="link older" onClick={older}>{t('chat.older')}</button></li>}
          {messages.length === 0 && (
            <li><Empty Icon={MessagesSquare} title={t('chat.quiet')}>{t('chat.start')}</Empty></li>
          )}
          {messages.map((m, i) => {
            const own = m.userId === session?.user.id;
            const follows = messages[i - 1]?.userId === m.userId;
            const quote = m.replyTo && !blocked.has(m.replyTo.userId) ? m.replyTo : null;
            const reactions = Object.entries(m.reactions ?? {}).filter(([, n]) => n > 0);
            return (
              <li key={m.id} className={`msg${own ? ' own' : ''}${follows ? ' follows' : ''}`}>
                {!own && (follows ? <span className="gap" /> : <Avatar name={m.name} seed={m.userId} size={30} />)}
                <div>
                  {!follows && <span className="meta"><span translate={own ? undefined : 'no'}>{own ? t('chat.you') : m.name}</span> · <time translate="no">{clock(m.createdAt)}</time></span>}
                  {follows && <span className="sr-only" translate="no">{m.name}:</span>}
                  {quote && <blockquote translate="no"><strong>{quote.name}</strong> {quote.text}</blockquote>}
                  <p translate="no">{m.text}</p>
                  {reactions.length > 0 && (
                    <span className="reactions">
                      {reactions.map(([key, n]) => (
                        <button key={key} type="button" aria-pressed={m.mine?.includes(key) ?? false}
                          aria-label={t('chat.count', { reaction: t(`reaction.${key}`), count: n })}
                          onClick={() => (session ? react(m, key) : onLogin())}>
                          <span aria-hidden="true" translate="no">{REACTIONS[key]} {n}</span>
                        </button>
                      ))}
                    </span>
                  )}
                  {open === m.id && (
                    <Actions message={m} own={own}
                      onReply={() => { setReplying(m); setOpen(null); document.getElementById('chat-text')?.focus(); }}
                      onReact={(key) => react(m, key)}
                      onReport={(reason) => act(async () => {
                        await matchApi(`/chat/${m.id}/report`, { body: { reason } });
                        setNote(t('chat.reported'));
                        setOpen(null);
                      })}
                      onBlock={() => act(async () => {
                        await api('/me/blocks', { body: { userId: m.userId } });
                        block(m.userId);
                        setNote(t('chat.blocked', { name: m.name }));
                        setOpen(null);
                      })}
                      onDelete={() => act(async () => {
                        await api(`/me/chat/${m.id}`, { method: 'DELETE' });
                        setOpen(null);
                      })} />
                  )}
                </div>
                {session && (
                  <button type="button" className="msg-tool" aria-expanded={open === m.id}
                    aria-label={t('chat.actions', { name: m.name, text: m.text })}
                    onClick={() => setOpen(open === m.id ? null : m.id)}>
                    <MoreHorizontal size={16} aria-hidden="true" />
                  </button>
                )}
                {staff && (
                  // The message leaves the list when the server says so, as it does for everyone.
                  <button type="button" className="msg-tool msg-remove"
                    aria-label={t('chat.remove', { name: m.name, text: m.text })}
                    onClick={() => act(() => matchApi(`/chat/${m.id}`, { method: 'DELETE' }))}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {unread && (
          <button type="button" className="newmsg" onClick={toBottom}>
            <ArrowDown size={14} aria-hidden="true" /> {t('chat.newMessages')}
          </button>
        )}
      </div>

      <div className="quick">
        {QUICK.map((key) => <button key={key} type="button" disabled={busy || wait > 0} onClick={() => send(t(key))}>{t(key)}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}{wait > 0 && ` (${wait}s)`}</p>}
      {note && <p className="note" role="status">{note}</p>}
      {replying && (
        <p className="replying">
          <span>{t('chat.replyingTo', { name: replying.name })}</span>
          <button type="button" className="msg-tool" aria-label={t('chat.stopReply')} onClick={() => setReplying(null)}>
            <X size={15} aria-hidden="true" />
          </button>
        </p>
      )}
      {session ? (
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <label className="sr-only" htmlFor="chat-text">{t('chat.message')}</label>
          <input id="chat-text" value={text} maxLength={300} autoComplete="off" placeholder={t('chat.placeholder')}
            onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="send" aria-label={t('chat.send')} disabled={busy || wait > 0 || !text.trim()}>
            <Send size={18} aria-hidden="true" />
          </button>
        </form>
      ) : <button type="button" className="btn btn-primary wide" onClick={onLogin}>{t('chat.logIn')}</button>}
    </div>
  );
}
