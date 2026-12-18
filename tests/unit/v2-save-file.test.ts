import { describe, it, expect, afterEach } from 'vitest';
import { saveFiles, savesBySharing, setNativeSaver, type SaveFile } from '../../src/v2/saveFile';

const files: SaveFile[] = [
  { name: 'a.csv', text: 'x', type: 'text/csv' },
  { name: 'b.json', text: '{}', type: 'application/json' },
];

afterEach(() => setNativeSaver(null));

describe('saveFiles on Android (share sheet)', () => {
  it('hands every file to the native saver in one go', async () => {
    const got: SaveFile[][] = [];
    setNativeSaver(async (f) => {
      got.push(f);
    });
    expect(savesBySharing()).toBe(true);
    expect(await saveFiles(files)).toBe('saved');
    expect(got).toEqual([files]);
  });

  it('closing the share sheet is not an error', async () => {
    setNativeSaver(async () => {
      throw new Error('Share canceled');
    });
    expect(await saveFiles(files)).toBe('cancelled');
  });

  it('a real failure (e.g. disk full) is reported', async () => {
    setNativeSaver(async () => {
      throw new Error('No space left on device');
    });
    await expect(saveFiles(files)).rejects.toThrow('No space left');
  });
});
