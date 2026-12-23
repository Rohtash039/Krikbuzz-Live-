import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, MessagesSquare, Send, Trash2 } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';
import { Avatar, Empty } from './ui.jsx';

const QUICK = ['What a shot!', 'Howzat!', 'Huge six!', 'Superb bowling', 'Game on!'];
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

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
        <ul ref={list} role="log" aria-label="Chat messages" tabIndex={0} onScroll={onScroll}>
          {messages.length === 0 && (
            <li><Empty Icon={MessagesSquare} title="It's quiet in here">Start the conversation.</Empty></li>
          )}
          {messages.map((m, i) => {
            const own = m.userId === session?.user.id;
            const follows = messages[i - 1]?.userId === m.userId;
            return (
              <li key={m.id} className={`msg${own ? ' own' : ''}${follows ? ' follows' : ''}`}>
                {!own && (follows ? <span className="gap" /> : <Avatar name={m.name} seed={m.userId} size={30} />)}
                <div>
                  {!follows && <span className="meta">{own ? 'You' : m.name} · {clock.format(new Date(m.createdAt))}</span>}
                  {follows && <span className="sr-only">{m.name}:</span>}
                  <p>{m.text}</p>
                </div>
                {staff && (
                  <button type="button" className="msg-remove" onClick={() => remove(m.id)}
                    aria-label={`Remove message from ${m.name}: ${m.text}`}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {unread && (
          <button type="button" className="newmsg" onClick={toBottom}>
            <ArrowDown size={14} aria-hidden="true" /> New messages
          </button>
        )}
      </div>

      <div className="quick">
        {QUICK.map((q) => <button key={q} type="button" disabled={busy || wait > 0} onClick={() => send(q)}>{q}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}{wait > 0 && ` (${wait}s)`}</p>}
      {session ? (
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <label className="sr-only" htmlFor="chat-text">Message</label>
          <input id="chat-text" value={text} maxLength={300} autoComplete="off" placeholder="Say something…"
            onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="send" aria-label="Send" disabled={busy || wait > 0 || !text.trim()}>
            <Send size={18} aria-hidden="true" />
          </button>
        </form>
      ) : <button type="button" className="btn btn-primary wide" onClick={onLogin}>Log in to chat</button>}
    </div>
  );
}
