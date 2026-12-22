import { useRef, useState } from 'react';
import { matchApi } from '../api.js';

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const EXAMPLES = ['Who is the top scorer?', 'What is the run rate?', 'Who took the last wicket?', 'How was the last over?'];

export function Ask() {
  const [question, setQuestion] = useState('');
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const recognition = useRef(null);

  async function ask(text, spoken = false) {
    const q = text.trim();
    if (!q || busy) return;
    setBusy(true);
    setError('');
    try {
      const { answer } = await matchApi('/ask', { body: { question: q } });
      setLog((l) => [{ q, answer, id: Date.now() }, ...l].slice(0, 10));
      setQuestion('');
      if (spoken && globalThis.speechSynthesis) {
        speechSynthesis.cancel();
        speechSynthesis.speak(new SpeechSynthesisUtterance(answer));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function listen() {
    if (listening) return recognition.current.stop();
    const rec = new Recognition();
    recognition.current = rec;
    rec.lang = 'en-IN';
    rec.onresult = (event) => {
      const heard = event.results[0][0].transcript;
      setQuestion(heard);
      ask(heard, true);
    };
    rec.onerror = (event) => setError(event.error === 'not-allowed'
      ? 'Microphone access is blocked.' : "Didn't catch that. Try again.");
    rec.onend = () => setListening(false);
    setError('');
    setListening(true);
    rec.start();
  }

  return (
    <section className="card">
      <h3>Ask the match</h3>
      <p className="hint">Answers come only from this match's ball-by-ball data.</p>
      <form onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <label className="sr-only" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={question} maxLength={300} placeholder="Who is the top scorer?"
          onChange={(e) => setQuestion(e.target.value)} />
        {Recognition && (
          <button type="button" onClick={listen} aria-pressed={listening}
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}>{listening ? '■' : '🎤'}</button>
        )}
        <button type="submit" disabled={busy || !question.trim()}>{busy ? '…' : 'Ask'}</button>
      </form>
      <div className="examples">
        {EXAMPLES.map((e) => <button type="button" key={e} onClick={() => ask(e)}>{e}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="answers" aria-live="polite">
        {log.map((item) => <li key={item.id}><b>{item.q}</b><p>{item.answer}</p></li>)}
      </ul>
    </section>
  );
}
