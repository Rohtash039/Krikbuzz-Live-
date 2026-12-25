import { useEffect, useRef, useState } from 'react';
import { Mic, Send, ShieldCheck, Sparkles, Square } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';
import { getLanguage, t } from '../i18n/index.js';

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const EXAMPLES = ['ask.q1', 'ask.q2', 'ask.q3', 'ask.q4', 'ask.q5', 'ask.q6'];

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
        speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(answer), { lang: 'en-IN' })); // answers are in English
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
    rec.lang = getLanguage() === 'hi' ? 'hi-IN' : 'en-IN';
    rec.onresult = (event) => ask(event.results[0][0].transcript, true);
    rec.onerror = (event) => setError(event.error === 'not-allowed'
      ? t('ask.micBlocked') : t('ask.missed'));
    rec.onend = () => setListening(false);
    setError('');
    setListening(true);
    rec.start();
  }

  const bot = <span className="bot" aria-hidden="true"><Sparkles size={15} /></span>;

  return (
    <div className="ask">
      <ul ref={list} aria-live="polite" aria-label={t('ask.list')}>
        <li className="reply">
          {bot}
          <div><p>{t('ask.intro')}</p></div>
        </li>
        {log.map((item) => (
          <li key={item.id} className="turn">
            <p className="q" translate="no">{item.q}</p>
            <div className="reply">
              {bot}
              <div>
                <p translate="no" lang="en">{item.answer}</p>
                <small className={item.answered ? 'grounded' : undefined}>
                  <ShieldCheck size={12} aria-hidden="true" /> {t(item.answered ? 'ask.grounded' : 'ask.outside')}
                </small>
              </div>
            </div>
          </li>
        ))}
        {pending && (
          <li className="turn">
            <p className="q" translate="no">{pending}</p>
            <div className="reply">{bot}<div><p className="typing" aria-label={t('ask.thinking')}><i /><i /><i /></p></div></div>
          </li>
        )}
      </ul>

      <div className="quick">
        {EXAMPLES.map((key) => <button type="button" key={key} disabled={Boolean(pending)} onClick={() => ask(t(key))}>{t(key)}</button>)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <label className="sr-only" htmlFor="ask-text">{t('ask.label')}</label>
        <input id="ask-text" value={question} maxLength={300} autoComplete="off"
          placeholder={t(listening ? 'ask.listening' : 'ask.placeholder')} onChange={(e) => setQuestion(e.target.value)} />
        {Recognition && (
          <button type="button" className={`mic${listening ? ' on' : ''}`} onClick={listen} aria-pressed={listening}
            aria-label={t(listening ? 'ask.stop' : 'ask.voice')}>
            {listening ? <Square size={16} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </button>
        )}
        <button type="submit" className="send" aria-label={t('ask.send')} disabled={Boolean(pending) || !question.trim()}>
          <Send size={18} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
