/** The phone's Back press steps back one level inside the app instead of closing it. */
import { describe, it, expect } from 'vitest';
import { backAction, handleBack, onBack, type BackState } from '../../src/v2/back';

const base: BackState = {
  joining: false, settleFriend: false, creating: false, renaming: false, inviting: false,
  settling: false, editing: false, viewingExpense: false, adding: false, pickingGroup: false,
  settings: false, route: 'home', tab: 'home',
};

describe('Back press', () => {
  it('leaves the app only from the Home tab with nothing open', () => {
    expect(backAction(base)).toBe('exit');
  });

  it('returns from a group to the tab it was opened from, then to Home', () => {
    expect(backAction({ ...base, route: 'group', tab: 'activity' })).toBe('leaveGroup');
    expect(backAction({ ...base, route: 'home', tab: 'activity' })).toBe('homeTab');
    expect(backAction({ ...base, route: 'stats', tab: 'friends' })).toBe('leaveStats');
  });

  it('closes what is on top first', () => {
    expect(backAction({ ...base, route: 'group', viewingExpense: true, editing: true })).toBe('closeEdit');
    expect(backAction({ ...base, route: 'group', adding: true })).toBe('closeAdd');
    expect(backAction({ ...base, route: 'group', inviting: true })).toBe('closeInvite');
    expect(backAction({ ...base, tab: 'you', settings: true })).toBe('closeSettings');
    expect(backAction({ ...base, joining: true, route: 'group' })).toBe('cancelJoin');
  });

  it('gives the press to the newest handler that takes it', () => {
    const calls: string[] = [];
    const offShell = onBack(() => (calls.push('shell'), true));
    const offSheet = onBack(() => (calls.push('sheet'), false));
    expect(handleBack()).toBe(true);
    expect(calls).toEqual(['sheet', 'shell']);
    offSheet();
    offShell();
    expect(handleBack()).toBe(false);
  });
});
