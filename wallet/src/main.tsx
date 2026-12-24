import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { nativeEdges, takeNativeLinks } from './app/bridge';
import { captureStart } from './app/start';
import { captureLink, offerLink } from './connect/link';
import { warmNet } from './net/api';
import { isBoughtPath } from './ramp/bought';
import { Bought } from './screens/bought';
import { watchEdges } from './ui/edges';
import { setThemeColor } from './ui/sky';
import { startTaps } from './ui/tap';
import './index.css';

const bought = isBoughtPath(window.location.pathname);
if (!bought) {
  captureLink();
  captureStart();
  takeNativeLinks(offerLink);
  warmNet();
}
if (/DigamberVaultWindows\/\d/.test(navigator.userAgent)) {
  document.documentElement.classList.add('dv-win');
  startTaps();
}

createRoot(document.getElementById('root') as HTMLElement).render(bought ? <Bought /> : <App />);
watchEdges((top, bottom) => {
  setThemeColor(top);
  if (!bought) nativeEdges(top, bottom);
});
