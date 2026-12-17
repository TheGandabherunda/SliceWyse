declare const __APP_VERSION__: string;

/** Shown on the You screen and Welcome footer. Replaced at build time from package.json. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
export const SOURCE_URL = 'https://github.com/TheGandabherunda/SliceWyse';
export const AUTHOR_NAME = 'TheGandabherunda';
export const AUTHOR_URL = 'https://gandabherunda.dpdns.org';
/** Where the web app is published; invite links from the Android app point here. */
export const PUBLIC_APP_URL = 'https://gandabherunda.dpdns.org/SliceWyse/';
/**
 * True in the Android app build (`npm run build:android`), where the page address is internal.
 * Screens and features ask this, never the build mode themselves, so web and Android stay one
 * codebase. The one exception is src/main.ts, which loads the Android-only pieces
 * (src/native-android.ts) with a direct check so the website build leaves them out
 * (tests/unit/web-build.test.ts).
 */
export const IS_NATIVE_APP: boolean = import.meta.env.MODE === 'android';
/** Static page shipped next to index.html (public/privacy.html). */
export const PRIVACY_URL = './privacy.html';
