import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import '@fontsource-variable/inter/wght.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/hero.css';
import './styles/match.css';
import './styles/fan.css';
import './styles/pages.css';

createRoot(document.getElementById('root')).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((err) => console.warn('service worker:', err.message));
}
