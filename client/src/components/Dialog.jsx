import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { t } from '../i18n/index.js';

export function Dialog({ open, onClose, labelledBy, children }) {
  const ref = useRef(null);
  useEffect(() => {
    if (open) ref.current.showModal();
    else ref.current.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby={labelledBy}
      onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">
        <button type="button" className="icon-btn close" onClick={onClose} aria-label={t('common.close')}><X size={18} aria-hidden="true" /></button>
        {children}
      </div>
    </dialog>
  );
}
