import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import { registerWorker } from './lib/pwa.js';
import '@fontsource-variable/inter/wght.css';
import 'virtual:brand.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/hero.css';
import './styles/match.css';
import './styles/fan.css';
import './styles/pages.css';

createRoot(document.getElementById('root')).render(<App />);

if (import.meta.env.PROD) registerWorker();
