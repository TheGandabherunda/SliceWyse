import { mount } from 'svelte';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/fraunces/full.css';
import './app.css';
import './ui/styles/tokens.css';
import './v2/theme/tokens.css';
import { applyAppearance, loadAppearance, watchSystemScheme } from './v2/theme/appearance';
import App from './App.svelte';

let appearance = loadAppearance();
applyAppearance(appearance);
watchSystemScheme(() => appearance);
window.addEventListener('storage', (e) => {
  if (e.key === 'slicewyse.appearance') {
    appearance = loadAppearance();
    applyAppearance(appearance);
  }
});

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
