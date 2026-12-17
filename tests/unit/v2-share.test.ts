/** Invite links can be shared to any app, in the browser and in the Android app. */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { canShare, setNativeSharer, shareLink } from '../../src/v2/share';

const data = { title: 'Join Goa trip on SliceWyse', text: 'Join "Goa trip"', url: 'https://x/#/join/abc' };

describe('Sharing a link', () => {
  afterEach(() => {
    setNativeSharer(null);
    vi.unstubAllGlobals();
  });

  it('uses the Android share sheet when the app registered one', async () => {
    const native = vi.fn().mockResolvedValue(undefined);
    setNativeSharer(native);
    expect(canShare()).toBe(true);
    expect(await shareLink(data)).toBe('shared');
    expect(native).toHaveBeenCalledWith(data);
  });

  it('uses the browser share sheet when there is no native one', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share });
    expect(canShare()).toBe(true);
    expect(await shareLink(data)).toBe('shared');
    expect(share).toHaveBeenCalledWith(data);
  });

  it('reports closing the sheet as cancelled, not as an error', async () => {
    setNativeSharer(() => Promise.reject(new Error('Share canceled')));
    expect(await shareLink(data)).toBe('cancelled');
  });

  it('says so when nothing can share (the copy button stays)', async () => {
    vi.stubGlobal('navigator', {});
    expect(canShare()).toBe(false);
    expect(await shareLink(data)).toBe('unavailable');
  });
});
