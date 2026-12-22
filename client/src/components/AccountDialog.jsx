import { useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { api, deleteAccount, updateUser } from '../api.js';
import { Dialog } from './Dialog.jsx';
import { PasswordField } from './PasswordField.jsx';

async function download() {
  const data = await api('/me/export');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = 'krikbuzz-my-data.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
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
      <h2 id="account-title">Your account</h2>
      <p>{user.email}{user.emailVerified ? ' · confirmed' : ''}</p>
      {!user.emailVerified && (
        <div className="account-part">
          <button type="button" className="link" disabled={busy}
            onClick={() => run('verify', () => api('/auth/resend', { method: 'POST' }), 'Sent. Check your email.')}>
            Email not confirmed. Send the link again
          </button>
          {say('verify')}
        </div>
      )}

      <form className="account-part" onSubmit={submit('name', async (body) => updateUser((await api('/me', { method: 'PATCH', body })).user), 'Name saved.')}>
        <label>Display name<input name="name" required maxLength={40} defaultValue={user.name} autoComplete="nickname" /></label>
        {say('name')}
        <button type="submit" className="btn" disabled={busy}>Save name</button>
      </form>

      <form className="account-part" onSubmit={submit('password', (body) => api('/auth/change-password', { body }), 'Password changed. Other devices were logged out.')}>
        <PasswordField name="currentPassword" label="Current password" />
        <PasswordField name="newPassword" label="New password" fresh />
        {say('password')}
        <button type="submit" className="btn" disabled={busy}>Change password</button>
      </form>

      <div className="account-part">
        <button type="button" className="btn" disabled={busy} onClick={() => run('export', download)}>
          <Download size={16} aria-hidden="true" /> Download my data
        </button>
        {say('export')}
      </div>

      {deleting ? (
        <form className="account-part" onSubmit={submit('delete', async ({ password }) => {
          await deleteAccount(password);
          onClose();
          notify('Your account and data have been deleted.', 'good');
        })}>
          <p>This removes your account, predictions and chat messages. It cannot be undone.</p>
          <PasswordField label="Password" />
          {say('delete')}
          <button type="submit" className="btn btn-danger" disabled={busy}>Delete my account for good</button>
          <button type="button" className="link" onClick={() => setDeleting(false)}>Keep my account</button>
        </form>
      ) : (
        <div className="account-part">
          <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
            <Trash2 size={16} aria-hidden="true" /> Delete account
          </button>
        </div>
      )}
    </Dialog>
  );
}
