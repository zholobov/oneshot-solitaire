// Bootstrap: wire up the app and register the service worker for offline use.
import { initApp } from './ui.js';

initApp();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {
      // offline/dev environments without SW support — the app still works
    });
  });
}
