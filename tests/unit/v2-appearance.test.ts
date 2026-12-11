import { describe, it, expect } from 'vitest';
import { DEFAULT_APPEARANCE, loadAppearance, resolveScheme, saveAppearance } from '../../src/v2/theme/appearance';

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('appearance settings', () => {
  it('defaults to terracotta and following the phone', () => {
    expect(loadAppearance(memoryStorage())).toEqual(DEFAULT_APPEARANCE);
    expect(DEFAULT_APPEARANCE).toEqual({ palette: 'terracotta', scheme: 'system' });
  });

  it('remembers teal + dark', () => {
    const s = memoryStorage();
    saveAppearance({ palette: 'teal', scheme: 'dark' }, s);
    expect(loadAppearance(s)).toEqual({ palette: 'teal', scheme: 'dark' });
  });

  it('ignores corrupted or unknown values', () => {
    const s = memoryStorage();
    s.setItem('slicewyse.appearance', '{"palette":"neon","scheme":"sepia"}');
    expect(loadAppearance(s)).toEqual(DEFAULT_APPEARANCE);
    s.setItem('slicewyse.appearance', 'not json');
    expect(loadAppearance(s)).toEqual(DEFAULT_APPEARANCE);
  });

  it('"match phone" follows the OS setting', () => {
    expect(resolveScheme('system', true)).toBe('dark');
    expect(resolveScheme('system', false)).toBe('light');
    expect(resolveScheme('light', true)).toBe('light');
  });
});
