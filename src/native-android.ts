/**
 * Android app only (loaded when the build mode is 'android'): connects the phone to the app.
 * - The phone's Back button/gesture goes to the app (src/v2/back.ts), which steps back one level;
 *   only on Home with nothing open does Back leave, by sending the app to the background.
 * - "Share link" opens Android's share sheet (WhatsApp, Telegram, Messages…), which the
 *   in-app WebView doesn't offer on its own.
 */
import { App } from '@capacitor/app';
import { Share } from '@capacitor/share';
import { handleBack } from './v2/back';
import { setNativeSharer } from './v2/share';

setNativeSharer(async ({ title, text, url }) => {
  await Share.share({ title, text, url, dialogTitle: 'Share invite link' });
});

void App.addListener('backButton', () => {
  if (!handleBack()) void App.minimizeApp();
});
