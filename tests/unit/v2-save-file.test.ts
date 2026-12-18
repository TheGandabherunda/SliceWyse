import { describe, it, expect, afterEach } from 'vitest';
import { canShareFile, saveFile, setNativeFileActions, shareFile, type SaveFile } from '../../src/v2/saveFile';

const file: SaveFile = { name: 'a.csv', text: 'x', type: 'text/csv' };

afterEach(() => setNativeFileActions(null));

describe('Save and Share in the Android app', () => {
  it('Save goes to the "Save to" screen with the file', async () => {
    const saved: SaveFile[] = [];
    const shared: SaveFile[] = [];
    setNativeFileActions({
      save: async (f) => (saved.push(f), true),
      share: async (f) => void shared.push(f),
    });
    expect(await saveFile(file)).toBe('saved');
    expect(saved).toEqual([file]);
    expect(shared).toEqual([]);
  });

  it('backing out of the "Save to" screen is not an error', async () => {
    setNativeFileActions({ save: async () => false, share: async () => undefined });
    expect(await saveFile(file)).toBe('cancelled');
  });

  it('Share goes to the share sheet, never the "Save to" screen', async () => {
    const saved: SaveFile[] = [];
    const shared: SaveFile[] = [];
    setNativeFileActions({
      save: async (f) => (saved.push(f), true),
      share: async (f) => void shared.push(f),
    });
    expect(canShareFile()).toBe(true);
    expect(await shareFile(file)).toBe('shared');
    expect(shared).toEqual([file]);
    expect(saved).toEqual([]);
  });

  it('closing the share sheet is not an error', async () => {
    setNativeFileActions({
      save: async () => true,
      share: async () => {
        throw new Error('Share canceled');
      },
    });
    expect(await shareFile(file)).toBe('cancelled');
  });

  it('a real failure (e.g. disk full) is reported', async () => {
    setNativeFileActions({
      save: async () => {
        throw new Error('No space left on device');
      },
      share: async () => undefined,
    });
    await expect(saveFile(file)).rejects.toThrow('No space left');
  });
});

describe('in a browser that can’t share files', () => {
  it('hides Share', () => {
    expect(canShareFile()).toBe(false);
  });
});
