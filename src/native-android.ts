/**
 * Android app only (loaded when the build mode is 'android'): connects the phone to the app.
 * - The phone's Back button/gesture goes to the app (src/v2/back.ts), which steps back one level;
 *   only on Home with nothing open does Back leave, by sending the app to the background.
 * - "Share link" opens Android's share sheet (WhatsApp, Telegram, Messages…), which the
 *   in-app WebView doesn't offer on its own.
 * - Files (Export, account backup), since the WebView ignores downloads:
 *   Save opens Android's "Save to" screen (our own SaveFile plugin, MainActivity registers it);
 *   Share writes the file to the app's cache folder and opens the share sheet with it attached.
 */
import { App } from '@capacitor/app';
import { registerPlugin } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { handleBack } from './v2/back';
import { setNativeSharer } from './v2/share';
import { setNativeFileActions } from './v2/saveFile';

/** android/app/src/main/java/…/SaveFilePlugin.java */
const SaveFile = registerPlugin<{
  save(options: { name: string; text: string; mimeType: string }): Promise<{ saved: boolean }>;
}>('SaveFile');

setNativeSharer(async ({ title, text, url }) => {
  await Share.share({ title, text, url, dialogTitle: 'Share invite link' });
});

setNativeFileActions({
  save: async (f) => (await SaveFile.save({ name: f.name, text: f.text, mimeType: f.type })).saved,
  share: async (f) => {
    const { uri } = await Filesystem.writeFile({
      path: `exports/${f.name}`,
      data: f.text,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    await Share.share({ files: [uri], dialogTitle: 'Share file' });
  },
});

void Filesystem.rmdir({ path: 'exports', directory: Directory.Cache, recursive: true }).catch(() => undefined);

void App.addListener('backButton', () => {
  if (!handleBack()) void App.minimizeApp();
});
