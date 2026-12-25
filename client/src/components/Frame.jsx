import { Header } from './Header.jsx';
import { AppBanners } from './AppBanners.jsx';
import { t } from '../i18n/index.js';

/** The top bar and the main landmark, around every page. */
export function Frame({ status = undefined, subtitle = undefined, banner = undefined, className = 'layout', children }) {
  return (
    <>
      <a className="skip" href="#main">{t('match.skip')}</a>
      <Header status={status} subtitle={subtitle} />
      <AppBanners />
      {banner}
      <main id="main" className={className} tabIndex={-1}>{children}</main>
    </>
  );
}
