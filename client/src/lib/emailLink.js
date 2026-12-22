import { useEffect, useState } from 'react';

/** A link from an account email: taken out of the address bar as soon as it is read. */
export function useEmailLink() {
  const [link, setLink] = useState(null);
  useEffect(() => {
    const read = () => {
      const found = /^#(verify|reset)=([\w-]+)$/.exec(location.hash);
      if (!found) return;
      history.replaceState(null, '', location.pathname + location.search);
      setLink({ kind: found[1], token: found[2] });
    };
    read();
    addEventListener('hashchange', read); // pasted into a tab that is already open
    return () => removeEventListener('hashchange', read);
  }, []);
  return link;
}
