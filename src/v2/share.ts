/**
 * Sharing a link to any app (WhatsApp, Telegram, Messages, email…) through the phone's share sheet.
 *
 * Browsers that support it use the Web Share API. Android's in-app WebView doesn't have it, so
 * the Android build registers its native share sheet here at start-up.
 */
export interface ShareData {
  title: string;
  text: string;
  url: string;
}
type Sharer = (data: ShareData) => Promise<void>;

let nativeSharer: Sharer | null = null;

/** Called once by the Android build with its native share sheet. */
export function setNativeSharer(sharer: Sharer | null): void {
  nativeSharer = sharer;
}

export function canShare(): boolean {
  return !!nativeSharer || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');
}

/** Opens the share sheet. 'cancelled' when the person closed it without picking an app. */
export async function shareLink(data: ShareData): Promise<'shared' | 'cancelled' | 'unavailable'> {
  const sharer: Sharer | null =
    nativeSharer ?? (typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (d) => navigator.share(d) : null);
  if (!sharer) return 'unavailable';
  try {
    await sharer(data);
    return 'shared';
  } catch {
    // Closing the share sheet rejects too (AbortError on the web, "Share canceled" on Android).
    return 'cancelled';
  }
}
