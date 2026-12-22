import { useEffect, useRef, useState } from 'react';
import { matchApi } from '../api.js';

export function Chat({ messages, session, onLogin, onSent }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef(null);

  // Follow new messages unless the reader has scrolled up.
  useEffect(() => {
    const el = list.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function send(event) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { message } = await matchApi('/chat', { token: session.token, body: { text } });
      onSent(message);
      setText('');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card chat">
      <h3>Fan chat</h3>
      <ul ref={list} role="log" aria-label="Chat messages" tabIndex={0}>
        {messages.length === 0 && <li className="empty">It's quiet. Start the conversation.</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.userId === session?.user.id ? 'me' : undefined}>
            <b>{m.name}</b> {m.text}
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      {session ? (
        <form onSubmit={send}>
          <label className="sr-only" htmlFor="chat-text">Message</label>
          <input id="chat-text" value={text} maxLength={300} autoComplete="off"
            placeholder="Say something about the match" onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={busy || !text.trim()}>Send</button>
        </form>
      ) : <button type="button" className="wide" onClick={onLogin}>Log in to chat</button>}
    </section>
  );
}
