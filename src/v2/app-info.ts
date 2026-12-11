declare const __APP_VERSION__: string;

/** Shown on the You screen and Welcome footer. Replaced at build time from package.json. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
export const SOURCE_URL = 'https://github.com/TheGandabherunda/SliceWyse';
export const AUTHOR_NAME = 'TheGandabherunda';
export const AUTHOR_URL = 'https://gandabherunda.dpdns.org';
/** Static page shipped next to index.html (public/privacy.html). */
export const PRIVACY_URL = './privacy.html';
