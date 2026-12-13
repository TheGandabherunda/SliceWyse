/**
 * An error whose message was written for the person using the app. Screens show these as they
 * are; anything else (network, library or browser errors) gets a plain fallback instead, so
 * technical text never reaches the screen.
 */
export class UserError extends Error {}

/** The message to show for a caught error: ours as written, anything else as `fallback`. */
export function messageFor(e: unknown, fallback: string): string {
  if (e instanceof UserError) return e.message;
  console.warn('SliceWyse:', e);
  return fallback;
}
