/**
 * When the account's groups are saved. Always on (they're part of the account); the caller only
 * holds it back until a new phone has brought the groups back. It saves a minute after changes
 * settle, so a burst of edits is one save; if no relay took it (offline), it tries again later.
 */

/** Wait this long after the last change before saving. */
export const BACKUP_DELAY_MS = 60_000;
/** After a failed save, try again this long later. */
const RETRY_MS = 10 * 60_000;

export type BackupStatus =
  | { state: 'off' }
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved'; at: number; groups: number }
  /** No relay took it (offline): it'll try again. */
  | { state: 'waiting'; at: number }
  | { state: 'failed'; at: number; problem: string };

export interface BackupRunnerOptions {
  isOn: () => boolean;
  save: () => Promise<{ groups: number; stored: boolean }>;
  onStatus?: (s: BackupStatus) => void;
}

export class BackupRunner {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private current: BackupStatus = { state: 'idle' };

  constructor(private readonly opts: BackupRunnerOptions) {}

  status(): BackupStatus {
    return this.opts.isOn() ? this.current : { state: 'off' };
  }

  private set(s: BackupStatus) {
    this.current = s;
    this.opts.onStatus?.(this.status());
  }

  private schedule(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.saveNow(), ms);
  }

  /** Something in a group changed: save a little later (one save for a burst of changes). */
  changed(): void {
    if (!this.opts.isOn()) return;
    this.schedule(BACKUP_DELAY_MS);
  }

  /** Saves straight away ("Back up now", or right after turning backup on). Never throws. */
  async saveNow(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.opts.isOn()) return;
    if (this.running) return this.running;
    this.running = (async () => {
      this.set({ state: 'saving' });
      try {
        const r = await this.opts.save();
        if (r.stored) this.set({ state: 'saved', at: Date.now(), groups: r.groups });
        else {
          this.set({ state: 'waiting', at: Date.now() });
          this.schedule(RETRY_MS);
        }
      } catch (e) {
        this.set({ state: 'failed', at: Date.now(), problem: e instanceof Error ? e.message : String(e) });
        this.schedule(RETRY_MS);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
