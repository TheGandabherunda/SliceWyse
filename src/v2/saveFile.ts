/**
 * Saving or sharing a file the person can keep (Export, account backup). Two separate actions,
 * the person picks:
 * - Save: in a browser, an ordinary download. In the Android app (whose WebView ignores
 *   downloads) Android's own "Save to" screen opens, starting in Downloads, so they pick the
 *   folder and name.
 * - Share: the phone's share sheet with the file attached (WhatsApp, email, Drive…). In the
 *   Android app always; in a browser only where it can share files.
 * The Android build registers its versions at start-up (src/native-android.ts).
 */
export interface SaveFile {
  name: string;
  text: string;
  type: string;
}
/** Resolves false when the person backed out of the "Save to" screen without saving. */
type NativeSave = (file: SaveFile) => Promise<boolean>;
type NativeShare = (file: SaveFile) => Promise<void>;

let nativeSave: NativeSave | null = null;
let nativeShare: NativeShare | null = null;

/** Called once by the Android build. */
export function setNativeFileActions(actions: { save: NativeSave; share: NativeShare } | null): void {
  nativeSave = actions?.save ?? null;
  nativeShare = actions?.share ?? null;
}

const isCancel = (e: unknown) =>
  (e instanceof DOMException && e.name === 'AbortError') || /cancel/i.test(String((e as Error)?.message ?? e));

function download({ name, text, type }: SaveFile): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves the file. 'cancelled' when the person closed the "Save to" screen. */
export async function saveFile(file: SaveFile): Promise<'saved' | 'cancelled'> {
  if (!nativeSave) {
    download(file);
    return 'saved';
  }
  return (await nativeSave(file)) ? 'saved' : 'cancelled';
}

function webFile(file: SaveFile): File | null {
  if (typeof File === 'undefined') return null;
  return new File([file.text], file.name, { type: file.type });
}

/** True when this phone or browser can share a file. */
export function canShareFile(): boolean {
  if (nativeShare) return true;
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') return false;
  const probe = webFile({ name: 'x.txt', text: 'x', type: 'text/plain' });
  return !!probe && navigator.canShare({ files: [probe] });
}

/** Opens the share sheet with the file. 'cancelled' when the person closed it. */
export async function shareFile(file: SaveFile): Promise<'shared' | 'cancelled'> {
  try {
    if (nativeShare) await nativeShare(file);
    else await navigator.share({ files: [webFile(file)!], title: file.name });
    return 'shared';
  } catch (e) {
    if (isCancel(e)) return 'cancelled';
    throw e;
  }
}
