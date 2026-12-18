/**
 * Saving a file the person can keep (Export, account backup).
 *
 * In a browser this is an ordinary download. Android's in-app WebView ignores downloads, so the
 * Android build registers a saver at start-up that writes the file inside the app and opens the
 * phone's share sheet with it attached (Files, Drive, WhatsApp, email…).
 */
export interface SaveFile {
  name: string;
  text: string;
  type: string;
}
type Saver = (files: SaveFile[]) => Promise<void>;

let nativeSaver: Saver | null = null;

/** Called once by the Android build. */
export function setNativeSaver(saver: Saver | null): void {
  nativeSaver = saver;
}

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

/**
 * Saves the files: downloads in a browser, the share sheet on Android. 'cancelled' when the
 * person closed the share sheet without picking anywhere to put them.
 */
export async function saveFiles(files: SaveFile[]): Promise<'saved' | 'cancelled'> {
  if (!nativeSaver) {
    files.forEach(download);
    return 'saved';
  }
  try {
    await nativeSaver(files);
    return 'saved';
  } catch (e) {
    if (/cancel/i.test(String((e as Error)?.message ?? e))) return 'cancelled';
    throw e;
  }
}

/** True when saving opens the share sheet (Android) rather than downloading. */
export function savesBySharing(): boolean {
  return !!nativeSaver;
}
