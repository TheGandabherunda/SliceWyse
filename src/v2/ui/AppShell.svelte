<script lang="ts">
  import './components/ui.css';
  import Dock from './components/Dock.svelte';
  import SyncStatusLine from './components/SyncStatusLine.svelte';
  import Home from './screens/Home.svelte';
  import Group from './screens/Group.svelte';
  import Stats from './screens/Stats.svelte';
  import AddExpense from './screens/AddExpense.svelte';
  import ExpenseDetail from './screens/ExpenseDetail.svelte';
  import SettleUp from './screens/SettleUp.svelte';
  import InviteSheet from './components/InviteSheet.svelte';
  import NewGroupSheet from './components/NewGroupSheet.svelte';
  import RenameGroupSheet from './components/RenameGroupSheet.svelte';
  import Join from './screens/Join.svelte';
  import You from './screens/You.svelte';
  import Settings from './screens/Settings.svelte';
  import Activity from './screens/Activity.svelte';
  import Friends from './screens/Friends.svelte';
  import SettleFriend from './screens/SettleFriend.svelte';
  import { activitySeenAt, loadAllGroups, loadGroup, loadGroupSummaries, markActivitySeen, type GroupData } from './data';
  import { buildActivity, unreadCount } from './activity';
  import { onGroupsRestored, onSyncChange, startSync } from '../sync/syncRuntime';
  import { isEncryptedGroup } from '../sync/writes';
  import type { Tab } from './viewModel';
  import { backAction, onBack } from '../back';

  interface Props {
    me: string;
    myName: string;
    onSignedOut: (then: 'welcome' | 'restore') => void;
  }

  let { me, myName: initialName, onSignedOut }: Props = $props();
  let settingsOpen = $state(false);
  // svelte-ignore state_referenced_locally
  let myName = $state(initialName);

  type Route = { name: 'home' } | { name: 'group'; id: string } | { name: 'stats'; id: string };

  let route = $state<Route>({ name: 'home' });
  let tab = $state<Tab>('home');
  let refreshKey = $state(0);
  let groupData = $state<GroupData | null>(null);
  let groupMissing = $state(false);

  /** An invite link that was opened (short #/j/… or long #/join/…), shown as the Join screen. */
  const isInviteHash = (hash: string) => hash.startsWith('#/j/') || hash.startsWith('#/join/');
  let joinLink = $state<string | null>(isInviteHash(location.hash) ? location.href : null);

  let addOpen = $state(false);
  /** The expense whose details are open (tapped in a group), if any. */
  let viewingId = $state<string | null>(null);
  const viewingExpense = $derived(viewingId ? groupData?.expenses.find((e) => e.id === viewingId && !e.isDeleted) : undefined);
  /** True while the details' Edit (keypad) screen is open on top of them. */
  let editingOpen = $state(false);
  let settleOpen = $state(false);
  let inviteOpen = $state(false);
  let renameOpen = $state(false);
  /** Whether a rename reaches everyone (encrypted group) or only this phone. */
  let renameShared = $state(true);
  let createOpen = $state(false);
  let pickGroupFor = $state<null | 'add' | 'settle'>(null);
  let pickOptions = $state<Array<{ id: string; name: string }>>([]);
  /** Set when + or Settle up had to open a group first: closing without saving goes back here. */
  let returnOnCancel = $state<Route | null>(null);

  const currentGroupId = $derived(route.name === 'home' ? null : route.id);

  async function refreshGroup() {
    if (!currentGroupId) return;
    const data = await loadGroup(currentGroupId);
    groupMissing = data === null;
    groupData = data;
  }

  $effect(() => {
    void currentGroupId;
    groupData = null;
    groupMissing = false;
    refreshGroup();
  });

  // Dev only: ?open=add / ?open=settle opens that screen on the current group, for screenshots.
  if (import.meta.env.DEV) {
    const open = new URLSearchParams(location.search).get('open');
    if (open === 'add') addOpen = true;
    if (open === 'settle') settleOpen = true;
  }

  function afterChange() {
    refreshKey++;
    refreshGroup();
  }

  // Activity: what counts as "new" is fixed while the tab is open, so new items stay marked
  // until you leave it; the dot on the tab shows when someone else added something since.
  // svelte-ignore state_referenced_locally
  let seenAt = $state(activitySeenAt(me));
  /** Settling up with one friend across all groups (opened from Friends). */
  let settleFriend = $state<{ pubkey: string; name: string } | null>(null);
  let activityDot = $state(false);

  async function checkUnread() {
    if (tab === 'activity') return;
    const items = buildActivity(await loadAllGroups(), me);
    activityDot = unreadCount(items, me, activitySeenAt(me)) > 0;
  }

  $effect(() => {
    void refreshKey;
    void tab;
    checkUnread();
  });

  // Encrypted sync: start once, and refresh the screens whenever a round brings something new.
  $effect(() => {
    void startSync();
    // Groups this phone has fallen behind on; screens reload only when that list changes.
    let behindKey = '';
    const stopSync = onSyncChange((_status, last) => {
      if (!last) return;
      const nowBehind = [...(last.behind ?? [])].sort().join(',');
      const behindChanged = nowBehind !== behindKey;
      behindKey = nowBehind;
      if (last.changedGroups.length || last.joined.length || last.admitted.length || behindChanged) afterChange();
    });
    // After signing in on a new phone, the account's groups come back by themselves: show them.
    const stopRestore = onGroupsRestored(() => afterChange());
    return () => {
      stopSync();
      stopRestore();
    };
  });

  /** Screens live in the address (#/g/<id>, #/g/<id>/stats) so the phone's back button works. */
  function routeFromHash(hash: string): Route {
    const m = /^#\/g\/([^/?]+)(\/stats)?$/.exec(hash);
    if (!m) return { name: 'home' };
    const id = decodeURIComponent(m[1]!);
    return m[2] ? { name: 'stats', id } : { name: 'group', id };
  }

  function hashFor(r: Route): string {
    if (r.name === 'home') return '';
    return `#/g/${encodeURIComponent(r.id)}${r.name === 'stats' ? '/stats' : ''}`;
  }

  function go(next: Route) {
    const target = hashFor(next);
    if (location.hash !== target) {
      if (target) location.hash = target;
      else history.pushState(null, '', location.pathname + location.search);
    }
    route = next;
    window.scrollTo({ top: 0 });
  }

  $effect(() => {
    const sync = () => {
      if (isInviteHash(location.hash)) {
        joinLink = location.href;
        return;
      }
      // The tab stays as it is: a group opened from Friends or Activity keeps that tab
      // highlighted, and going back lands on that tab's list again.
      const next = routeFromHash(location.hash);
      route = next;
      // Browser Back out of a group while Add expense / Settle up was open: close them, so they
      // don't pop up again the next time a group is opened. (Checks `next`, not `route`: reading
      // `route` here would make this effect re-run on every route change, and loop.)
      if (next.name === 'home') {
        addOpen = false;
        settleOpen = false;
        returnOnCancel = null;
      }
    };
    sync();
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  });

  /** Add/settle from Home needs a group: use the only one, or ask which. */
  async function needGroup(kind: 'add' | 'settle') {
    if (currentGroupId) {
      if (kind === 'add') addOpen = true;
      else settleOpen = true;
      return;
    }
    const groups = (await loadGroupSummaries(me)).map((s) => ({ id: s.group.id, name: s.group.name }));
    if (groups.length === 0) {
      createOpen = true;
      return;
    }
    if (groups.length === 1) {
      openInGroup(groups[0]!.id, kind);
      return;
    }
    pickOptions = groups;
    pickGroupFor = kind;
  }

  function picked(id: string) {
    const kind = pickGroupFor;
    pickGroupFor = null;
    if (kind) openInGroup(id, kind);
  }

  /** Opens Add expense / Settle up for a group from a tab; remembers the tab's screen for a cancel. */
  function openInGroup(id: string, kind: 'add' | 'settle') {
    returnOnCancel = route;
    go({ name: 'group', id });
    if (kind === 'add') addOpen = true;
    else settleOpen = true;
  }

  /** Closed without saving: go back to where + / Settle up was tapped, if it had to open a group. */
  function cancelled() {
    const back = returnOnCancel;
    returnOnCancel = null;
    if (!back) return;
    // The group was opened with a new history entry; step back over it so the phone's Back
    // and the browser history stay in step, and show the old screen straight away.
    if (location.hash) history.back();
    route = back;
  }

  function closeAdd() {
    addOpen = false;
    cancelled();
  }

  function closeSettle() {
    settleOpen = false;
    cancelled();
  }

  function navigate(next: Tab) {
    if (tab === 'activity' && next !== 'activity') markActivitySeen(me);
    if (next === 'activity' && tab !== 'activity') {
      seenAt = activitySeenAt(me);
      activityDot = false;
    }
    tab = next;
    settingsOpen = false;
    if (route.name !== 'home') go({ name: 'home' });
  }

  // The phone's Back button/gesture (Android app): close what's on top, then step out a level,
  // ending on Home. On the web the browser's own history does this.
  $effect(() =>
    onBack(() => {
      const action = backAction({
        joining: !!joinLink,
        settleFriend: !!settleFriend,
        creating: createOpen,
        renaming: renameOpen,
        inviting: inviteOpen,
        settling: settleOpen,
        editing: editingOpen,
        viewingExpense: !!viewingId,
        adding: addOpen,
        pickingGroup: !!pickGroupFor,
        settings: settingsOpen,
        route: route.name,
        tab,
      });
      switch (action) {
        case 'cancelJoin':
          joinLink = null;
          go({ name: 'home' });
          break;
        case 'closeSettleFriend':
          settleFriend = null;
          break;
        case 'closeNewGroup':
          createOpen = false;
          break;
        case 'closeRename':
          renameOpen = false;
          break;
        case 'closeInvite':
          inviteOpen = false;
          break;
        case 'closeSettleUp':
          closeSettle();
          break;
        case 'closeEdit':
          editingOpen = false;
          break;
        case 'closeExpense':
          viewingId = null;
          break;
        case 'closeAdd':
          closeAdd();
          break;
        case 'closeGroupPicker':
          pickGroupFor = null;
          break;
        case 'closeSettings':
          settingsOpen = false;
          break;
        case 'leaveStats':
          if (route.name === 'stats') go({ name: 'group', id: route.id });
          break;
        case 'leaveGroup':
          go({ name: 'home' });
          break;
        case 'homeTab':
          navigate('home');
          break;
        case 'exit':
          return false;
      }
      return true;
    }),
  );

  /** Opens a group from Friends or Activity; that tab stays highlighted and Back returns to it. */
  function openFromTab(groupId: string) {
    if (tab === 'activity') {
      markActivitySeen(me);
      seenAt = activitySeenAt(me);
    }
    go({ name: 'group', id: groupId });
  }
</script>

<div class="v2-app">
  {#if route.name === 'home' && tab === 'you' && settingsOpen}
    <Settings {me} onBack={() => (settingsOpen = false)} {onSignedOut} />
  {:else if route.name === 'home' && tab === 'you'}
    <You {me} {myName} onNameChanged={(n) => (myName = n)} onOpenSettings={() => (settingsOpen = true)} />
  {:else if route.name === 'home' && tab === 'activity'}
    <Activity {me} {refreshKey} {seenAt} onOpenGroup={openFromTab} />
  {:else if route.name === 'home' && tab === 'friends'}
    <Friends
      {me}
      {refreshKey}
      onOpenGroup={openFromTab}
      onInvite={() => (createOpen = true)}
      onSettle={(pubkey, name) => (settleFriend = { pubkey, name })}
    />
  {:else if route.name === 'home'}
    <Home
      {me}
      {myName}
      {refreshKey}
      onOpenGroup={(id) => go({ name: 'group', id })}
      onCreateGroup={() => (createOpen = true)}
      onSettleUp={() => needGroup('settle')}
      onProfile={() => navigate('you')}
    />
  {:else if groupMissing}
    <main class="v2-page">
      <div class="v2-empty" style="margin-top:72px">
        <p>This group isn't on this device.</p>
        <button class="v2-pill quiet" style="flex:none" onclick={() => go({ name: 'home' })}>Back to Home</button>
      </div>
    </main>
  {:else if groupData && route.name === 'group'}
    <Group
      {me}
      data={groupData}
      onBack={() => go({ name: 'home' })}
      onSettleUp={() => (settleOpen = true)}
      onStats={() => go({ name: 'stats', id: route.name === 'group' ? route.id : '' })}
      onInvite={() => (inviteOpen = true)}
      onOpenExpense={(id) => {
        viewingId = id;
        editingOpen = false;
      }}
      onRename={async () => {
        renameShared = groupData ? await isEncryptedGroup(groupData.group.id) : true;
        renameOpen = true;
      }}
    />
  {:else if groupData && route.name === 'stats'}
    <Stats {me} data={groupData} onBack={() => go({ name: 'group', id: route.name === 'stats' ? route.id : '' })} />
  {:else}
    <main class="v2-page" aria-busy="true" aria-label="Loading group">
      <div class="v2-topbar"></div>
      <div class="skel title"></div>
      <div class="skel card"></div>
      <div class="skel list"></div>
    </main>
  {/if}

  <SyncStatusLine {refreshKey} />
  <Dock
    active={tab}
    {activityDot}
    onNavigate={navigate}
    onAdd={() => needGroup('add')}
    addLabel={groupData && route.name !== 'home' ? `Add expense to ${groupData.group.name}` : 'Add expense'}
  />

  {#if pickGroupFor}
    <div class="scrim" role="presentation" onclick={() => (pickGroupFor = null)}></div>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Choose a group">
      <h2 class="v2-label">{pickGroupFor === 'add' ? 'Add an expense to…' : 'Settle up in…'}</h2>
      <div class="v2-list" style="margin-top:12px">
        {#each pickOptions as g (g.id)}
          <button class="v2-row" onclick={() => picked(g.id)}><span class="grow name">{g.name}</span></button>
        {/each}
      </div>
    </div>
  {/if}

  {#if groupData}
    {#if addOpen}
      <AddExpense
        {me}
        data={groupData}
        onClose={closeAdd}
        onSaved={() => {
          // Saved: stay on the group it was added to.
          addOpen = false;
          returnOnCancel = null;
          afterChange();
        }}
      />
    {:else if viewingExpense}
      {#if editingOpen}
        {#key viewingExpense.id}
          <AddExpense
            {me}
            data={groupData}
            editing={viewingExpense}
            onClose={() => (editingOpen = false)}
            onSaved={() => {
              editingOpen = false;
              afterChange();
            }}
          />
        {/key}
      {:else}
        <ExpenseDetail
          {me}
          data={groupData}
          expense={viewingExpense}
          onClose={() => (viewingId = null)}
          onEdit={() => (editingOpen = true)}
          onDeleted={() => {
            viewingId = null;
            afterChange();
          }}
        />
      {/if}
    {/if}
    {#if settleOpen}
      <SettleUp
        {me}
        data={groupData}
        onClose={closeSettle}
        onSaved={() => {
          settleOpen = false;
          returnOnCancel = null;
          afterChange();
        }}
      />
    {/if}
    {#if inviteOpen}
      <InviteSheet groupId={groupData.group.id} groupName={groupData.group.name} onClose={() => (inviteOpen = false)} />
    {/if}
    {#if renameOpen}
      <RenameGroupSheet
        groupId={groupData.group.id}
        currentName={groupData.group.name}
        shared={renameShared}
        onClose={() => (renameOpen = false)}
        onRenamed={() => {
          renameOpen = false;
          afterChange();
        }}
      />
    {/if}
  {/if}
  {#if settleFriend}
    <SettleFriend
      {me}
      friend={settleFriend.pubkey}
      friendName={settleFriend.name}
      onClose={() => (settleFriend = null)}
      onSaved={() => {
        settleFriend = null;
        afterChange();
      }}
    />
  {/if}
  {#if createOpen}
    <NewGroupSheet
      onClose={() => (createOpen = false)}
      onCreated={(id) => {
        createOpen = false;
        afterChange();
        go({ name: 'group', id });
      }}
    />
  {/if}
  {#if joinLink}
    <Join
      link={joinLink}
      onJoined={(id) => {
        joinLink = null;
        afterChange();
        go({ name: 'group', id });
      }}
      onCancel={() => {
        joinLink = null;
        go({ name: 'home' });
      }}
    />
  {/if}
</div>

<style>
  .skel { background: var(--surface); border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--card-border); }
  .skel.title { height: 44px; width: 70%; margin-top: 2px; border-radius: 12px; }
  .skel.card { height: 200px; margin-top: 54px; }
  .skel.list { height: 200px; margin-top: 44px; }
  .scrim { position: fixed; inset: 0; background: var(--scrim); z-index: 40; }
  .sheet {
    position: fixed; left: 50%; transform: translateX(-50%); bottom: 0; z-index: 41;
    width: min(100%, 600px); background: var(--surface); border-radius: 28px 28px 0 0;
    padding: 20px 20px calc(28px + var(--safe-bottom));
  }
</style>
