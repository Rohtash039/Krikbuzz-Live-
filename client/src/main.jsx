import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import { registerWorker } from './lib/pwa.js';
import { ready } from './i18n/index.js';
import '@fontsource-variable/inter/wght.css';
import 'virtual:brand.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/hero.css';
import './styles/match.css';
import './styles/fan.css';
import './styles/pages.css';

// Only Hindi has to be waited for.
ready.then(() => createRoot(document.getElementById('root')).render(<App />));

// After the page has loaded: its downloads must not compete with drawing the first screen.
if (import.meta.env.PROD) addEventListener('load', registerWorker, { once: true });
