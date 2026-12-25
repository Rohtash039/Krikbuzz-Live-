import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, MessagesSquare, Send, Trash2 } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';
import { locale, t } from '../i18n/index.js';
import { Avatar, Empty } from './ui.jsx';

const QUICK = ['chat.q1', 'chat.q2', 'chat.q3', 'chat.q4', 'chat.q5'];
const clock = (date) => new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(date));

export function Chat({ messages, session, onLogin, onSent }) {
  const matchApi = useMatchApi();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [unread, setUnread] = useState(false);
  const staff = ['moderator', 'admin'].includes(session?.user.role);
  const list = useRef(null);
  const pinned = useRef(true); // the reader is at the bottom, so follow new messages

  const toBottom = () => {
    list.current.scrollTop = list.current.scrollHeight;
    pinned.current = true;
    setUnread(false);
  };

  useLayoutEffect(() => {
    if (pinned.current) toBottom();
    else setUnread(true);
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

  async function send(value) {
    if (!session) return onLogin();
    if (!value.trim() || busy || wait) return;
    setBusy(true);
    setError('');
    try {
      const { message } = await matchApi('/chat', { body: { text: value } });
      pinned.current = true;
      onSent(message);
      setText('');
    } catch (e) {
      setError(e.message);
      if (e.status === 429) setWait(5);
    } finally {
      setBusy(false);
    }
  }

  // The message leaves the list when the server says so, as it does for everyone.
  async function remove(id) {
    setError('');
    try {
      await matchApi(`/chat/${id}`, { method: 'DELETE' });
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="chat">
      <div className="chat-scroll">
        <ul ref={list} role="log" aria-label={t('chat.list')} tabIndex={0} onScroll={onScroll}>
          {messages.length === 0 && (
            <li><Empty Icon={MessagesSquare} title={t('chat.quiet')}>{t('chat.start')}</Empty></li>
          )}
          {messages.map((m, i) => {
            const own = m.userId === session?.user.id;
            const follows = messages[i - 1]?.userId === m.userId;
            return (
              <li key={m.id} className={`msg${own ? ' own' : ''}${follows ? ' follows' : ''}`}>
                {!own && (follows ? <span className="gap" /> : <Avatar name={m.name} seed={m.userId} size={30} />)}
                <div>
                  {!follows && <span className="meta"><span translate={own ? undefined : 'no'}>{own ? t('chat.you') : m.name}</span> · {clock(m.createdAt)}</span>}
                  {follows && <span className="sr-only" translate="no">{m.name}:</span>}
                  <p translate="no">{m.text}</p>
                </div>
                {staff && (
                  <button type="button" className="msg-remove" onClick={() => remove(m.id)}
                    aria-label={t('chat.remove', { name: m.name, text: m.text })}>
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
