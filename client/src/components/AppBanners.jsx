import { useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { applyUpdate, install, usePwa } from '../lib/pwa.js';
import { t } from '../i18n/index.js';

const DISMISSED = 'install-dismissed';
// Safari on iPhone and iPad cannot be asked to install, only explained.
const iosBrowser = /iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone;

export function AppBanners() {
  const { install: offer, waiting } = usePwa();
  const [dismissed, setDismissed] = useState(() => {
    try { return Boolean(localStorage.getItem(DISMISSED)); } catch { return false; }
  });
  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(DISMISSED, '1'); } catch { /* storage blocked: asks again next visit */ }
  };

  if (waiting) {
    return (
      <div className="appbar" role="status">
        <span>{t('app.updateReady')}</span>
        <button type="button" className="btn btn-sm btn-primary" onClick={applyUpdate}><RefreshCw size={14} aria-hidden="true" /> {t('app.reload')}</button>
      </div>
    );
  }
  if (dismissed || (!offer && !iosBrowser)) return null;
  return (
    <div className="appbar" role="status">
      <span>{t(offer ? 'app.install' : 'app.iosSteps')}</span>
      {offer && (
        <button type="button" className="btn btn-sm btn-primary" onClick={install}><Download size={14} aria-hidden="true" /> {t('app.installButton')}</button>
      )}
      <button type="button" className="icon-btn" aria-label={t('app.dismiss')} onClick={dismiss}><X size={16} aria-hidden="true" /></button>
    </div>
  );
}
