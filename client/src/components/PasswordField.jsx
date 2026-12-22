import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** `fresh` for a password being chosen, otherwise one the fan already has. */
export function PasswordField({ name = 'password', label = 'Password', fresh = false }) {
  const [reveal, setReveal] = useState(false);
  return (
    <label>{label}
      <span className="password">
        <input name={name} type={reveal ? 'text' : 'password'} required minLength={fresh ? 6 : 1} maxLength={200}
          autoComplete={fresh ? 'new-password' : 'current-password'} placeholder={fresh ? 'At least 6 characters' : ''} />
        <button type="button" onClick={() => setReveal((r) => !r)} aria-label={`${reveal ? 'Hide' : 'Show'} ${label.toLowerCase()}`}>
          {reveal ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </span>
    </label>
  );
}
