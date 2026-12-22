import { useEffect, useState } from 'react';
import { matchApi } from '../api.js';

const supported = 'serviceWorker' in navigator && 'PushManager' in globalThis;

const decodeKey = (key) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Opt-in wicket notifications. */
export function Alerts() {
  const [sub, setSub] = useState(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (supported) navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then(setSub);
  }, []);

  if (!supported) return null;

  async function toggle() {
    setMessage('');
    try {
      const registration = await navigator.serviceWorker.ready;
      if (sub) {
        await matchApi('/push', { method: 'DELETE', body: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
        return setSub(null);
      }
      if ((await Notification.requestPermission()) !== 'granted') return setMessage('Notifications are blocked.');
      const { publicKey } = await matchApi('/push-key');
      const created = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: decodeKey(publicKey),
      });
      await matchApi('/push', { body: created.toJSON() });
      setSub(created);
    } catch (e) {
      setMessage(e.message);
    }
  }

  return (
    <>
      <button type="button" className="ghost" onClick={toggle} aria-pressed={Boolean(sub)}>
        {sub ? '🔔 Wickets on' : '🔕 Wicket alerts'}
      </button>
      {message && <span className="error" role="alert">{message}</span>}
    </>
  );
}
