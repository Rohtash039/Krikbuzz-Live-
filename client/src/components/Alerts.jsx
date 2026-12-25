import { useEffect, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import { useMatchApi } from '../lib/match.js';
import { t } from '../i18n/index.js';

const supported = 'serviceWorker' in navigator && 'PushManager' in globalThis;

const decodeKey = (key) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** Opt-in wicket notifications. */
/** `open` is false where there will be no more wickets; then it can only be turned off. */
export function Alerts({ notify, open = true }) {
  const matchApi = useMatchApi();
  const [sub, setSub] = useState(null);

  useEffect(() => {
    if (supported) navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then(setSub);
  }, []);

  if (!supported || (!open && !sub)) return null;

  async function toggle() {
    try {
      const registration = await navigator.serviceWorker.ready;
      if (sub) {
        await matchApi('/push', { method: 'DELETE', body: sub.toJSON() });
        await sub.unsubscribe();
        setSub(null);
        return notify(t('alerts.turnedOff'));
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        return notify(t('alerts.blocked'), 'bad');
      }
      const { publicKey } = await matchApi('/push-key');
      const created = await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: decodeKey(publicKey),
      });
      await matchApi('/push', { body: created.toJSON() });
      setSub(created);
      notify(t('alerts.turnedOn'), 'good');
    } catch (e) {
      notify(e.message, 'bad');
    }
  }

  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-pressed={Boolean(sub)} aria-label={t('alerts.label')}
      title={t(sub ? 'alerts.on' : 'alerts.get')}>
      {sub ? <BellRing size={19} aria-hidden="true" /> : <Bell size={19} aria-hidden="true" />}
    </button>
  );
}
