import './cspConfig';
import { mount } from 'svelte';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/fraunces/full.css';
import './app.css';
import './v2/theme/tokens.css';
import { applyAppearance, loadAppearance, watchSystemScheme } from './v2/theme/appearance';
import App from './App.svelte';
import { captureInstallPrompt } from './v2/install';

let appearance = loadAppearance();
if (import.meta.env.DEV) {
  // Dev only: ?theme=light|dark|black&palette=teal|terracotta to review screens without changing settings.
  const q = new URLSearchParams(location.search);
  const theme = q.get('theme');
  const palette = q.get('palette');
  if (theme === 'light' || theme === 'dark' || theme === 'black') appearance = { ...appearance, scheme: theme };
  if (palette === 'teal' || palette === 'terracotta') appearance = { ...appearance, palette };
}
applyAppearance(appearance);
watchSystemScheme(() => appearance);
window.addEventListener('storage', (e) => {
  if (e.key === 'slicewyse.appearance') {
    appearance = loadAppearance();
    applyAppearance(appearance);
  }
});

if (import.meta.env.DEV) {
  // Dev only: show uncaught errors on screen so they are visible in screenshots and on phones without devtools.
  const show = (msg: string) => {
    let box = document.getElementById('dev-errors');
    if (!box) {
      box = document.createElement('pre');
      box.id = 'dev-errors';
      box.style.cssText =
        'position:fixed;left:8px;right:8px;top:8px;z-index:99999;max-height:60vh;overflow:auto;margin:0;padding:10px;' +
        'background:#3a0d0d;color:#ffd7d0;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap;border-radius:8px';
      document.body.appendChild(box);
    }
    box.textContent += msg + '\n\n';
  };
  window.addEventListener('error', (e) => show(`Error: ${e.message}\n${(e.error as Error)?.stack ?? ''}`));
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as Error;
    show(`Unhandled: ${r?.message ?? String(r)}\n${r?.stack ?? ''}`);
  });
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    const text = args
      .map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ''}` : typeof a === 'string' ? a : JSON.stringify(a)))
      .join(' ');
    if (document.body) show(`console.error: ${text}`);
  };
}

if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  const { loadDemoData } = await import('./v2/dev/demoData');
  await loadDemoData();
}

// Before mounting: Chrome fires its "can install" event early, and the Home card needs it.
captureInstallPrompt();

// Android app: the phone's Back gesture and share sheet (not part of the web build).
// Checks the build mode directly, not IS_NATIVE_APP: only a check written here is replaced at
// build time and lets the website build drop the Android code (tests/unit/web-build.test.ts).
if (import.meta.env.MODE === 'android') await import('./native-android');

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
