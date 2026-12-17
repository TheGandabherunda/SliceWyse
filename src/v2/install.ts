/**
 * "Install the app" support.
 *
 * Android/desktop Chrome fire `beforeinstallprompt` once, early, when the app can be installed;
 * we keep it so the Home screen can open the real install dialog later. iPhone Safari has no such
 * event, so there we show the Share → Add to Home Screen steps instead. Nothing shows once the
 * app is running installed, or after the person dismisses the card.
 */

import { IS_NATIVE_APP } from './app-info';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallOffer =
  | { kind: 'none' } // installed, dismissed, or this browser can't install
  | { kind: 'prompt' } // Chrome/Edge/Samsung: we can open the install dialog
  | { kind: 'ios' }; // iPhone/iPad Safari: show the manual steps

const DISMISSED_KEY = 'slicewyse.installCardDismissed';

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function isStandalone(win: Window = window): boolean {
  return win.matchMedia?.('(display-mode: standalone)').matches === true || (win.navigator as { standalone?: boolean }).standalone === true;
}

export function isIosSafari(ua: string = navigator.userAgent, maxTouchPoints = navigator.maxTouchPoints): boolean {
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  // Other iOS browsers (Chrome, Firefox, …) can't add to the home screen themselves.
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}

export function wasDismissed(storage: Pick<Storage, 'getItem'> = localStorage): boolean {
  try {
    return storage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInstall(storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(DISMISSED_KEY, '1');
  } catch {
    /* private mode: it just shows again next time */
  }
  notify();
}

export function currentOffer(): InstallOffer {
  if (IS_NATIVE_APP || installed || isStandalone() || wasDismissed()) return { kind: 'none' };
  if (deferred) return { kind: 'prompt' };
  if (isIosSafari()) return { kind: 'ios' };
  return { kind: 'none' };
}

/** Calls `fn` whenever the offer may have changed; returns an unsubscribe function. */
export function onOfferChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Opens the browser's install dialog. Resolves true if the person installed it. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null; // the event can only be used once
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') installed = true;
  notify();
  return outcome === 'accepted';
}

/** Call once at startup, before the app mounts, so the early event isn't missed. */
export function captureInstallPrompt(win: Window = window): void {
  win.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep Chrome's own mini-bar away; we show our card instead
    deferred = e as InstallPromptEvent;
    notify();
  });
  win.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    notify();
  });
}
