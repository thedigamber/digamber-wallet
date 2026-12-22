import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { warmNet } from './net/api';
import './index.css';

warmNet();
if (/DigamberVaultWindows\/\d/.test(navigator.userAgent)) document.documentElement.classList.add('dv-win');

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
