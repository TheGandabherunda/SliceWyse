/**
 * One codebase for the website and the Android app: the Android-only pieces (Capacitor, the
 * Back gesture hook, the native share sheet) must never end up in the website build, and the
 * website must keep its offline service worker. Builds both and checks the output.
 *
 * Slow (two production builds), so it only runs when asked: `npm run check:all` or
 * `BUILD_CHECK=1 npx vitest run tests/unit/web-build.test.ts`.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = process.env.BUILD_CHECK === '1';
const root = join(__dirname, '..', '..');

function build(mode: 'production' | 'android'): string {
  const out = mkdtempSync(join(tmpdir(), `slicewyse-${mode}-`));
  execFileSync('npx', ['vite', 'build', '--mode', mode, '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: root,
    stdio: 'pipe',
  });
  return out;
}

function allJs(dir: string): string {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (p.endsWith('.js')) files.push(p);
    }
  };
  walk(dir);
  return files.map((f) => readFileSync(f, 'utf8')).join('\n');
}

describe.skipIf(!run)('web and Android builds from one codebase', () => {
  let web = '';
  let android = '';
  beforeAll(() => {
    web = build('production');
    android = build('android');
    return () => {
      rmSync(web, { recursive: true, force: true });
      rmSync(android, { recursive: true, force: true });
    };
  }, 300_000);

  it('the website contains no Android-only code', () => {
    const js = allJs(web);
    expect(js).not.toMatch(/@capacitor\//);
    expect(js).not.toMatch(/registerPlugin\(["']App["']/);
    expect(js).not.toMatch(/minimizeApp/);
    expect(js).not.toMatch(/dialogTitle:\s*["']Share invite link/);
  });

  it('the website keeps its offline service worker; the app does not need one', () => {
    expect(existsSync(join(web, 'sw.js'))).toBe(true);
    expect(existsSync(join(android, 'sw.js'))).toBe(false);
  });

  it('the Android build includes the Back gesture and share sheet', () => {
    const js = allJs(android);
    expect(js).toMatch(/minimizeApp/);
    expect(js).toMatch(/Share invite link/);
  });
});
