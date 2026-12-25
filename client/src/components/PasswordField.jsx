import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { t } from '../i18n/index.js';

/** `fresh` for a password being chosen, otherwise one the fan already has. */
export function PasswordField({ name = 'password', label = t('auth.password'), fresh = false }) {
  const [reveal, setReveal] = useState(false);
  return (
    <label>{label}
      <span className="password">
        <input name={name} type={reveal ? 'text' : 'password'} required minLength={fresh ? 6 : 1} maxLength={200}
          autoComplete={fresh ? 'new-password' : 'current-password'} placeholder={fresh ? t('auth.passwordHint') : ''} />
        <button type="button" onClick={() => setReveal((r) => !r)} aria-label={t(reveal ? 'auth.hide' : 'auth.show', { what: label.toLowerCase() })}>
          {reveal ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </span>
    </label>
  );
}
