export type Palette = 'terracotta' | 'teal';
/** 'black' is Dark with true-black surfaces for OLED screens. */
export type SchemePreference = 'light' | 'dark' | 'black' | 'system';

export interface Appearance {
  palette: Palette;
  scheme: SchemePreference;
}

const STORAGE_KEY = 'slicewyse.appearance';
export const DEFAULT_APPEARANCE: Appearance = { palette: 'terracotta', scheme: 'system' };

export function loadAppearance(storage: Pick<Storage, 'getItem'> = localStorage): Appearance {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<Appearance>;
    return {
      palette: parsed.palette === 'teal' ? 'teal' : 'terracotta',
      scheme: parsed.scheme === 'light' || parsed.scheme === 'dark' || parsed.scheme === 'black' ? parsed.scheme : 'system',
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(value: Appearance, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(value));
}

export function resolveScheme(pref: SchemePreference, prefersDark: boolean): 'light' | 'dark' {
  if (pref === 'system') return prefersDark ? 'dark' : 'light';
  return pref === 'black' ? 'dark' : pref;
}

/** Applies the appearance to <html> and the browser/OS chrome colour (status bar on Android). */
export function applyAppearance(value: Appearance, doc: Document = document, prefersDark?: boolean): void {
  const dark = prefersDark ?? doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const root = doc.documentElement;
  root.dataset.palette = value.palette;
  root.dataset.theme = resolveScheme(value.scheme, dark);
  // Black keeps every dark-mode rule and only swaps the surfaces (tokens.css).
  if (value.scheme === 'black') root.dataset.black = '';
  else delete root.dataset.black;
  const chrome = getComputedStyle(root).getPropertyValue('--chrome').trim();
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]:not([media])');
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = 'theme-color';
    doc.head.appendChild(meta);
  }
  if (chrome) meta.content = chrome;
}

/** Keeps "match phone" in sync when the OS switches between light and dark. */
export function watchSystemScheme(get: () => Appearance, doc: Document = document): () => void {
  const mq = doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  if (!mq) return () => {};
  const onChange = () => {
    if (get().scheme === 'system') applyAppearance(get(), doc, mq.matches);
  };
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
