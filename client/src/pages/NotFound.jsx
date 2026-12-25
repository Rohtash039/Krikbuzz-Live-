import { SearchX } from 'lucide-react';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';
import { t } from '../i18n/index.js';

export function NotFound({ title = t('notfound.title') }) {
  return (
    <Frame className="page">
      <Empty Icon={SearchX} title={title} action={<Link className="btn btn-primary" to="/matches">{t('notfound.all')}</Link>}>
        {t('notfound.note')}
      </Empty>
    </Frame>
  );
}
