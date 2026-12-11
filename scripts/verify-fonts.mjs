// Checks the production build ships Fraunces + Inter locally and caches them for offline use.
import { readdirSync, readFileSync } from 'node:fs';

const assets = readdirSync('dist/assets');
const sw = readFileSync('dist/sw.js', 'utf8');
const css = assets.filter((f) => f.endsWith('.css')).map((f) => readFileSync(`dist/assets/${f}`, 'utf8')).join('\n');
const tokens = readFileSync('src/v2/theme/tokens.css', 'utf8');

const checks = [
  ['Fraunces font file in build', assets.some((f) => /^fraunces-latin-full-normal.*\.woff2$/.test(f))],
  ['Fraunces latin-ext (₹) file in build', assets.some((f) => /^fraunces-latin-ext-full-normal.*\.woff2$/.test(f))],
  ['Inter font file in build', assets.some((f) => /^inter-latin-wght-normal.*\.woff2$/.test(f))],
  ['Inter latin-ext (₹) file in build', assets.some((f) => /^inter-latin-ext-wght-normal.*\.woff2$/.test(f))],
  ['fonts precached by service worker', /fraunces-latin-full-normal[^"']*\.woff2/.test(sw) && /inter-latin-wght-normal[^"']*\.woff2/.test(sw)],
  ['only latin + latin-ext fonts precached', !/(greek|cyrillic|vietnamese)[^"']*\.woff2/.test(sw)],
  ['no Google Fonts / remote font URLs', !/fonts\.(googleapis|gstatic)\.com|fonts\.coollabs\.io/.test(css + sw)],
  ['Fraunces declared in CSS', css.includes("'Fraunces Variable'") || css.includes('"Fraunces Variable"')],
  ['heading weight 200', /--display-weight:\s*200;/.test(tokens)],
  ['SOFT 100 and WONK 0', /--display-variation:\s*'SOFT' 100, 'WONK' 0;/.test(tokens)],
  ['body font is Inter', /--font:\s*'Inter Variable'/.test(tokens)],
];

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
