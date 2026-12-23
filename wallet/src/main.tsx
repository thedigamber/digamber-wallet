import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { takeNativeLinks } from './app/bridge';
import { captureLink, offerLink } from './connect/link';
import { warmNet } from './net/api';
import { isBoughtPath } from './ramp/bought';
import { Bought } from './screens/bought';
import './index.css';

const bought = isBoughtPath(window.location.pathname);
if (!bought) {
  captureLink();
  takeNativeLinks(offerLink);
  warmNet();
}
if (/DigamberVaultWindows\/\d/.test(navigator.userAgent)) document.documentElement.classList.add('dv-win');

createRoot(document.getElementById('root') as HTMLElement).render(bought ? <Bought /> : <App />);
