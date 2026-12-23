import { Header } from './Header.jsx';

/** The top bar and the main landmark, around every page. */
export function Frame({ status, subtitle, banner, className = 'layout', children }) {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <Header status={status} subtitle={subtitle} />
      {banner}
      <main id="main" className={className} tabIndex={-1}>{children}</main>
    </>
  );
}
