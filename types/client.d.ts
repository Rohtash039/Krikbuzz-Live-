// What the React code uses that the browser's and React's own types leave out. Types only.
import 'react';

declare module 'react' {
  interface SVGAttributes<T> {
    translate?: 'yes' | 'no';
  }
  interface CSSProperties {
    /** CSS variables, e.g. the team colour of a card. */
    [name: `--${string}`]: string | number | undefined;
  }
}

declare global {
  interface Navigator {
    /** Safari: whether the page was opened from the home screen. */
    standalone?: boolean;
  }
}
