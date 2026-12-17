/**
 * The phone's Back button/gesture inside the app.
 *
 * The browser handles Back on the web. In the Android app nothing did, so Back closed the app
 * from anywhere. The Android build sends Back here instead: the newest handler that takes it
 * wins (a screen with its own pop-up registers after the app shell, so it goes first), and if
 * nobody takes it the app is sent to the background as Android expects on the first screen.
 */
import type { Tab } from './ui/viewModel';

type Handler = () => boolean;
const handlers: Handler[] = [];

/** Registers a Back handler; returns true from it when it used the press. Call the result to remove it. */
export function onBack(handler: Handler): () => void {
  handlers.push(handler);
  return () => {
    const i = handlers.lastIndexOf(handler);
    if (i >= 0) handlers.splice(i, 1);
  };
}

/** Gives a Back press to the newest handler that wants it. False means: leave the app. */
export function handleBack(): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) if (handlers[i]!()) return true;
  return false;
}

/** What is open in the app shell, top layer first in `backAction`'s order. */
export interface BackState {
  joining: boolean;
  settleFriend: boolean;
  creating: boolean;
  renaming: boolean;
  inviting: boolean;
  settling: boolean;
  editing: boolean;
  viewingExpense: boolean;
  adding: boolean;
  pickingGroup: boolean;
  settings: boolean;
  route: 'home' | 'group' | 'stats';
  tab: Tab;
}

export type BackAction =
  | 'cancelJoin'
  | 'closeSettleFriend'
  | 'closeNewGroup'
  | 'closeRename'
  | 'closeInvite'
  | 'closeSettleUp'
  | 'closeEdit'
  | 'closeExpense'
  | 'closeAdd'
  | 'closeGroupPicker'
  | 'closeSettings'
  | 'leaveStats'
  | 'leaveGroup'
  | 'homeTab'
  | 'exit';

/** One Back press closes the topmost thing open, then steps out a level, ending on Home. */
export function backAction(s: BackState): BackAction {
  if (s.joining) return 'cancelJoin';
  if (s.settleFriend) return 'closeSettleFriend';
  if (s.creating) return 'closeNewGroup';
  if (s.renaming) return 'closeRename';
  if (s.inviting) return 'closeInvite';
  if (s.settling) return 'closeSettleUp';
  if (s.editing) return 'closeEdit';
  if (s.viewingExpense) return 'closeExpense';
  if (s.adding) return 'closeAdd';
  if (s.pickingGroup) return 'closeGroupPicker';
  if (s.settings) return 'closeSettings';
  if (s.route === 'stats') return 'leaveStats';
  if (s.route === 'group') return 'leaveGroup';
  if (s.tab !== 'home') return 'homeTab';
  return 'exit';
}
