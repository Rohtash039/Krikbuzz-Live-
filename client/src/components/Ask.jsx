import { useEffect, useRef, useState } from 'react';
import { Mic, Send, ShieldCheck, Sparkles, Square } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const EXAMPLES = [
  'Who is the top scorer?', 'What is the run rate?', 'Who took the last wicket?',
  'How was the last over?', "What's the partnership?", 'Who has the most sixes?',
];

/** `log` lives with the caller so the conversation survives switching tabs. */
export function Ask({ log, setLog }) {
  const matchApi = useMatchApi();
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState('');
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const recognition = useRef(null);
  const list = useRef(null);

  useEffect(() => {
    list.current.scrollTop = list.current.scrollHeight;
  }, [log, pending]);

  async function ask(text, spoken = false) {
    const q = text.trim();
    if (!q || pending) return;
    setPending(q);
    setError('');
    setQuestion('');
    try {
      const { answer, answered } = await matchApi('/ask', { body: { question: q } });
      setLog((l) => [...l, { q, answer, answered, id: Date.now() }].slice(-20));
      if (spoken && globalThis.speechSynthesis) {
        speechSynthesis.cancel();
        speechSynthesis.speak(new SpeechSynthesisUtterance(answer));
      }
    } catch (e) {
      setError(e.message);
      setQuestion(q);
    } finally {
      setPending('');
    }
  }

  function listen() {
    if (listening) return recognition.current.stop();
    const rec = new Recognition();
    recognition.current = rec;
    rec.lang = 'en-IN';
    rec.onresult = (event) => ask(event.results[0][0].transcript, true);
    rec.onerror = (event) => setError(event.error === 'not-allowed'
      ? 'Microphone access is blocked.' : "Didn't catch that. Try again.");
    rec.onend = () => setListening(false);
    setError('');
    setListening(true);
    rec.start();
  }

  const bot = <span className="bot" aria-hidden="true"><Sparkles size={15} /></span>;

  return (
    <div className="ask">
      <ul ref={list} aria-live="polite" aria-label="Questions and answers">
        <li className="reply">
          {bot}
          <div><p>Ask me about this match. I answer only from its ball-by-ball data, so I never make up a number.</p></div>
        </li>
        {log.map((item) => (
          <li key={item.id} className="turn">
            <p className="q">{item.q}</p>
            <div className="reply">
              {bot}
              <div>
                <p>{item.answer}</p>
                <small className={item.answered ? 'grounded' : undefined}>
                  <ShieldCheck size={12} aria-hidden="true" /> {item.answered ? 'From match data' : 'Outside the match data'}
                </small>
              </div>
            </div>
          </li>
        ))}
        {pending && (
          <li className="turn">
            <p className="q">{pending}</p>
            <div className="reply">{bot}<div><p className="typing" aria-label="Thinking"><i /><i /><i /></p></div></div>
          </li>
        )}
      </ul>

      <div className="quick">
        {EXAMPLES.map((e) => <button type="button" key={e} disabled={Boolean(pending)} onClick={() => ask(e)}>{e}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <label className="sr-only" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={question} maxLength={300} autoComplete="off"
          placeholder={listening ? 'Listening…' : 'Ask about the match…'} onChange={(e) => setQuestion(e.target.value)} />
        {Recognition && (
          <button type="button" className={`mic${listening ? ' on' : ''}`} onClick={listen} aria-pressed={listening}
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}>
            {listening ? <Square size={16} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </button>
        )}
        <button type="submit" className="send" aria-label="Ask" disabled={Boolean(pending) || !question.trim()}>
          <Send size={18} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
