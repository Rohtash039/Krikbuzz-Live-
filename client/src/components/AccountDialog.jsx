import { useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { api, deleteAccount, updateUser } from '../api.js';
import { Dialog } from './Dialog.jsx';
import { PasswordField } from './PasswordField.jsx';
import { t } from '../i18n/index.js';
import { SLUG } from '../../../shared/brand.js';

async function download() {
  const data = await api('/me/export');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = `${SLUG}-my-data.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Who has been blocked from this fan's chat, and a way back. */
function Blocked({ open }) {
  const [blocked, setBlocked] = useState([]);
  const load = () => api('/me/blocks').then((body) => setBlocked(body.blocked), () => {});
  useEffect(() => { if (open) load(); }, [open]);
  return (
    <div className="account-part">
      <h3>{t('blocked.title')}</h3>
      {blocked.length === 0 && <p>{t('blocked.none')}</p>}
      {blocked.map((b) => (
        <button key={b.userId} type="button" className="btn"
          onClick={() => api(`/me/blocks/${b.userId}`, { method: 'DELETE' }).then(load, () => {})}>
          {t('blocked.undo', { name: b.name })}
        </button>
      ))}
    </div>
  );
}

export function AccountDialog({ open, session, onClose, notify }) {
  const [message, setMessage] = useState(null); // { where, text, bad }
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => { setMessage(null); setDeleting(false); }, [open]);

  // Messages appear beside what was done: toasts would sit behind the dialog.
  async function run(where, work, done) {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      if (done) setMessage({ where, text: done });
    } catch (e) {
      setMessage({ where, text: e.message, bad: true });
    } finally {
      setBusy(false);
    }
  }
  const say = (where) => message?.where === where && (
    <p className={message.bad ? 'error' : 'note'} role={message.bad ? 'alert' : 'status'}>{message.text}</p>
  );
  const submit = (where, work, done) => (event) => {
    event.preventDefault();
    const form = event.target;
    const body = Object.fromEntries(new FormData(form));
    run(where, async () => { await work(body); if (where === 'password') form.reset(); }, done);
  };

  if (!session) return null;
  const { user } = session;

  return (
    <Dialog open={open} onClose={onClose} labelledBy="account-title">
      <h2 id="account-title">{t('account.title')}</h2>
      <p translate="no">{user.emailVerified ? t('account.confirmed', { email: user.email }) : user.email}</p>
      {!user.emailVerified && (
        <div className="account-part">
          <button type="button" className="link" disabled={busy}
            onClick={() => run('verify', () => api('/auth/resend', { method: 'POST' }), t('account.sent'))}>
            {t('account.resend')}
          </button>
          {say('verify')}
        </div>
      )}

      <form className="account-part" onSubmit={submit('name', async (body) => updateUser((await api('/me', { method: 'PATCH', body })).user), t('account.nameSaved'))}>
        <label>{t('account.displayName')}<input name="name" required maxLength={40} defaultValue={user.name} autoComplete="nickname" /></label>
        {say('name')}
        <button type="submit" className="btn" disabled={busy}>{t('account.saveName')}</button>
      </form>

      <form className="account-part" onSubmit={submit('password', async (body) => {
        await api('/auth/change-password', { body });
        if (user.hasPassword === false) updateUser({ ...user, hasPassword: true });
      }, user.hasPassword === false ? t('account.passwordSet') : t('account.passwordDone'))}>
        {user.hasPassword !== false && <PasswordField name="currentPassword" label={t('auth.currentPassword')} />}
        <PasswordField name="newPassword" label={t('auth.newPassword')} fresh />
        {say('password')}
        <button type="submit" className="btn" disabled={busy}>
          {user.hasPassword === false ? t('account.setPassword') : t('account.changePassword')}
        </button>
      </form>

      <Blocked open={open} />

      <div className="account-part">
        <button type="button" className="btn" disabled={busy} onClick={() => run('export', download)}>
          <Download size={16} aria-hidden="true" /> {t('account.download')}
        </button>
        {say('export')}
      </div>

      {deleting ? (
        <form className="account-part" onSubmit={submit('delete', async (body) => {
          await deleteAccount(user.hasPassword === false ? { confirmEmail: body.confirmEmail } : body.password);
          onClose();
          notify(t('account.deleted'), 'good');
        })}>
          <p>{t('account.deleteWarning')}</p>
          {user.hasPassword === false ? (
            <label>{t('account.confirmEmail')}<input translate="no" name="confirmEmail" type="email" required placeholder={user.email} /></label>
          ) : (
            <PasswordField label={t('auth.password')} />
          )}
          {say('delete')}
          <button type="submit" className="btn btn-danger" disabled={busy}>{t('account.deleteConfirm')}</button>
          <button type="button" className="link" onClick={() => setDeleting(false)}>{t('account.keep')}</button>
        </form>
      ) : (
        <div className="account-part">
          <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
            <Trash2 size={16} aria-hidden="true" /> {t('account.delete')}
          </button>
        </div>
      )}
    </Dialog>
  );
}
