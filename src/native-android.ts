/**
 * Android app only (loaded when the build mode is 'android'): connects the phone to the app.
 * - The phone's Back button/gesture goes to the app (src/v2/back.ts), which steps back one level;
 *   only on Home with nothing open does Back leave, by sending the app to the background.
 * - "Share link" opens Android's share sheet (WhatsApp, Telegram, Messages…), which the
 *   in-app WebView doesn't offer on its own.
 * - Saving a file (Export, account backup) writes it to the app's cache folder and opens the
 *   share sheet with it attached, since the WebView ignores downloads.
 */
import { App } from '@capacitor/app';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { handleBack } from './v2/back';
import { setNativeSharer } from './v2/share';
import { setNativeSaver } from './v2/saveFile';

setNativeSharer(async ({ title, text, url }) => {
  await Share.share({ title, text, url, dialogTitle: 'Share invite link' });
});

setNativeSaver(async (files) => {
  const uris: string[] = [];
  for (const f of files) {
    const { uri } = await Filesystem.writeFile({
      path: `exports/${f.name}`,
      data: f.text,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    uris.push(uri);
  }
  await Share.share({ files: uris, dialogTitle: files.length > 1 ? 'Save your files' : 'Save your file' });
});

void App.addListener('backButton', () => {
  if (!handleBack()) void App.minimizeApp();
});
