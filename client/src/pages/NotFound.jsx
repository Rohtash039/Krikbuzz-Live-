import { SearchX } from 'lucide-react';
import { Frame } from '../components/Frame.jsx';
import { Empty } from '../components/ui.jsx';
import { Link } from '../lib/router.jsx';

export function NotFound({ title = 'Page not found' }) {
  return (
    <Frame className="page">
      <Empty Icon={SearchX} title={title} action={<Link className="btn btn-primary" to="/matches">See all matches</Link>}>
        The address may be mistyped, or what was there has gone.
      </Empty>
    </Frame>
  );
}
