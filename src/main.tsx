import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

const CHUNK_RELOAD_KEY = 'notulis_chunk_reload_attempted';

// Recover gracefully if a stale index.html references an outdated JS/CSS chunk after deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    if (!sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});

function renderFatalFallback(message: string) {
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  const wrapper = document.createElement('div');
  wrapper.className =
    'min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B1120] p-6';

  const card = document.createElement('div');
  card.className =
    'max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4';

  const heading = document.createElement('h2');
  heading.className = 'text-lg font-semibold text-slate-900 dark:text-slate-100';
  heading.textContent = 'Aplikasi Gagal Dimuat';

  const desc = document.createElement('p');
  desc.className = 'text-sm text-slate-600 dark:text-slate-400 leading-relaxed';
  desc.textContent = message || 'Terjadi kesalahan saat memulai aplikasi.';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'px-4 py-2 text-sm font-medium rounded-lg bg-sky-600 text-white hover:bg-sky-700 cursor-pointer';
  btn.textContent = 'Bersihkan Cache & Muat Ulang';
  btn.onclick = () => {
    void (async () => {
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch {
        // ignore
      }
      window.location.reload();
    })();
  };

  card.append(heading, desc, btn);
  wrapper.append(card);
  rootEl.replaceChildren(wrapper);
}

try {
  const rootElement = document.getElementById('root');
  if (!rootElement) {
    throw new Error('Elemen root aplikasi tidak ditemukan.');
  }
  createRoot(rootElement).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    // ignore
  }
} catch (err) {
  console.error('Fatal mount error:', err);
  renderFatalFallback(err instanceof Error ? err.message : String(err));
}

// In development, automatically clean up any stale dev service worker that can cause white screens / 504 deps.
if (import.meta.env.DEV) {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) =>
        Promise.all(
          regs
            .filter((r) => r.active?.scriptURL.includes('dev-sw.js') || r.installing?.scriptURL.includes('dev-sw.js'))
            .map((r) => r.unregister())
        )
      )
      .catch(() => {});
  }
} else {
  try {
    registerSW({
      immediate: true,
      onRegisterError(error) {
        console.warn('Service worker registration failed:', error);
      },
    });
  } catch (err) {
    console.warn('Service worker registration skipped:', err);
  }
}
