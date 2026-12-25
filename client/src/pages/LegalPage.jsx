import { useEffect } from 'react';
import { Frame } from '../components/Frame.jsx';
import { PRIVACY, TERMS } from '../legal.js';
import { t } from '../i18n/index.js';
import { pageTitle } from '../lib/title.js';

function Legal({ title, sections }) {
  useEffect(() => { document.title = pageTitle(title); });
  return (
    <Frame className="page legal">
      <h2>{title}</h2>
      <p className="draft" role="note">{t('legal.draft')}</p>
      <div lang="en" translate="no">
        {sections.map(([heading, ...paragraphs]) => (
          <section key={heading}>
            <h3>{heading}</h3>
            {paragraphs.map((part) => (Array.isArray(part)
              ? <ul key={part[0]}>{part.map((item) => <li key={item}>{item}</li>)}</ul>
              : <p key={part}>{part}</p>))}
          </section>
        ))}
      </div>
    </Frame>
  );
}

export const PrivacyPage = () => <Legal title={t('legal.privacy')} sections={PRIVACY} />;
export const TermsPage = () => <Legal title={t('legal.terms')} sections={TERMS} />;
