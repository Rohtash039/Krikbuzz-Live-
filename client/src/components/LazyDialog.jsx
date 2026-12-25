import { Component, Suspense, useState } from 'react';
import { t } from '../i18n/index.js';

/** A dialog whose code could not be fetched, usually because a newer version replaced it. */
class DialogError extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFail(t('app.changedNote'));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Fetches a dialog's code the first time it is opened, and keeps it mounted after. */
export function LazyDialog({ open, onFail, children }) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  if (!seen) return null;
  return (
    <DialogError onFail={onFail}>
      <Suspense fallback={null}>{children}</Suspense>
    </DialogError>
  );
}
