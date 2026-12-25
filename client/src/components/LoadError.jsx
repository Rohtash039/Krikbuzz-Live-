import { Component } from 'react';
import { RefreshCw } from 'lucide-react';
import { t } from '../i18n/index.js';
import { Frame } from './Frame.jsx';
import { Empty } from './ui.jsx';

/** A page whose code will not load, most often because a newer version replaced it. */
export class LoadError extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Frame className="page">
        <Empty Icon={RefreshCw} title={t('app.changed')} action={(
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>{t('app.reload')}</button>
        )}>{t('app.changedNote')}</Empty>
      </Frame>
    );
  }
}
