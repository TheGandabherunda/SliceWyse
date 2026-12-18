/**
 * When the account's groups are saved: not while held back (a new phone that hasn't brought its
 * groups back yet), then shortly after changes (one save for a burst of changes), and again later
 * if the phone was offline.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BackupRunner, BACKUP_DELAY_MS } from '../../src/v2/sync/backupRunner';

describe('when backups run', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('never saves while held back (a new phone still bringing its groups back)', async () => {
    const save = vi.fn(async () => ({ groups: 1, stored: true }));
    const r = new BackupRunner({ isOn: () => false, save });
    r.changed();
    await vi.advanceTimersByTimeAsync(BACKUP_DELAY_MS * 3);
    expect(save).not.toHaveBeenCalled();
  });

  it('saves once, a short while after a burst of changes', async () => {
    const save = vi.fn(async () => ({ groups: 2, stored: true }));
    const r = new BackupRunner({ isOn: () => true, save });
    r.changed();
    await vi.advanceTimersByTimeAsync(BACKUP_DELAY_MS / 2);
    r.changed();
    r.changed();
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(BACKUP_DELAY_MS);
    expect(save).toHaveBeenCalledTimes(1);
    expect(r.status()).toMatchObject({ state: 'saved', groups: 2 });
  });

  it('tries again later when no relay took it, and says it is waiting', async () => {
    let ok = false;
    const save = vi.fn(async () => ({ groups: 1, stored: ok }));
    const r = new BackupRunner({ isOn: () => true, save });
    r.changed();
    await vi.advanceTimersByTimeAsync(BACKUP_DELAY_MS);
    expect(r.status().state).toBe('waiting');
    ok = true;
    await vi.advanceTimersByTimeAsync(BACKUP_DELAY_MS * 10);
    expect(r.status().state).toBe('saved');
  });

  it('a failure is reported, not thrown', async () => {
    const save = vi.fn(async () => {
      throw new Error('signer said no');
    });
    const r = new BackupRunner({ isOn: () => true, save });
    await r.saveNow();
    expect(r.status()).toMatchObject({ state: 'failed' });
  });

  it('"Back up now" saves straight away', async () => {
    const save = vi.fn(async () => ({ groups: 3, stored: true }));
    const r = new BackupRunner({ isOn: () => true, save });
    await r.saveNow();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
