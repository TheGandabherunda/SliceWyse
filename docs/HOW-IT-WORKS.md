# How SliceWyse works

This explains the current design: groups encrypted with MLS through the Marmot protocol. It replaces the older design documents, which described the first version (a shared NIP-44 group key) and are no longer accurate.

## The short version

- There is **no SliceWyse server**. The app is static files on GitHub Pages; everything runs on your phone.
- Phones talk to each other through **public Nostr relays**. By default these are `wss://nos.lol`, `wss://relay.primal.net`, `wss://offchain.pub`, `wss://nostr.mom` and `wss://relay.snort.social`.
- Each group is an **MLS group** (Messaging Layer Security, RFC 9420) run over Nostr with [Marmot](https://github.com/marmot-protocol/marmot) via [marmot-ts](https://github.com/marmot-protocol/marmot-ts). Only the group's members hold the keys.
- Every change — an expense, an edit, a settlement, a new name — is a small **group event**. It is encrypted for the group, and each phone rebuilds balances from those events.

## Group events

Each change travels as an unsigned Nostr "rumor" (kind `31500`). Its content `{ v, type, payload }` is encrypted by MLS before it leaves the phone (`src/v2/sync/GroupEvents.ts`).

| Event | What it carries |
|---|---|
| `GROUP_CREATED` | The group: name, currency, first members |
| `GROUP_UPDATED` | A new group name. Any member can rename; the most recent rename wins |
| `MEMBERSHIP_ADDED` / `MEMBERSHIP_REMOVED` | Someone joining or leaving |
| `EXPENSE_CREATED` / `EXPENSE_UPDATED` / `EXPENSE_DELETED` | One expense: title, amount, currency, who paid, how it's split, date |
| `SETTLEMENT_CREATED` / `SETTLEMENT_DELETED` | One payment between two people |
| `MEMBER_PAYMENT_DETAILS` | A member's UPI ID or payment link, if they chose to share it |
| `MEMBER_PROFILE_UPDATED` | A member's display name and avatar, shared only inside groups |
| `INVITE_CREATED` | An invite's lookup hash and decryption key (never the secret itself), so any member can admit the person |
| `REJOIN_KEY_SET` | The group's private rejoin key, allowing an existing member on a restored device to request re-entry |
| `GROUP_SNAPSHOT` | A full copy of the group, sent to a newcomer so they start with the history |

Each phone checks events before applying them. Only members' events count, a group can't be re-created over an existing one, an expense can only be edited or deleted within its own group, and a late edit can't bring back a deleted expense (`src/v2/sync/applyGroupEvent.ts`).

## What goes over the network

| Nostr kind | What it is | Visible to relays |
|---|---|---|
| `445` | Encrypted group messages (MLS) | An `h` tag with the group's Nostr id, the sender's one-off key, timing and size. Not the contents. |
| `1059` | Gift-wrapped MLS welcome for someone who just joined | A `p` tag naming the recipient |
| `30078` | Encrypted per-account group backup (index + chunked parts) | That the account stores opaque app data, approximate size and timing |
| `30443` | Key package (the public half a joiner offers so they can be added) | The joiner's public key |
| `30519` | Join request, encrypted with the invite key | A `d`/`h` tag with the invite's lookup hash, and an expiry |
| `30520` | Short-link invite details, encrypted and signed by a one-time key derived from the invite secret | A `d` tag with the details lookup ID and expiry |

Relays also see your IP address, like any website you connect to.

## Invites

1. A short invite link looks like `…/SliceWyse/#/j/1<secret>` (legacy long links `…/SliceWyse/#/join/<data>` still work). The secret — 16 bytes for short links, 32 bytes for legacy links — lives after the `#`, which browsers never send to a server. For short links, the group name, inviter name, relays and 7-day expiry are published encrypted on the relays (kind `30520`), signed by a one-time key derived from the secret.
2. From the secret, the app derives a **lookup hash** and an **invite key** (two SHA-256 values; `src/v2/sync/invites.ts`). The inviter shares only these with the group, inside MLS, so any member can admit the newcomer.
3. The joiner publishes a fresh key package and a join request encrypted with the invite key, tagged with the lookup hash.
4. A member who is online finds the request, checks it, adds the newcomer to the MLS group, makes them an admin, and sends them a snapshot of the group.
5. **Only one member admits each newcomer.** Members take turns a minute apart, inviter first. If two did it at once, the group's encryption would split in two (`ADMIT_TURN_MS` in `src/v2/sync/MarmotSync.ts`).
6. The joiner only accepts a welcome that matches the key package it published and the group name in its link, so nobody can pull it into a different group.

**New phone:** restore your backup and open a fresh invite link. If you're already in the group, the member who admits you removes your old phone and adds the new one in a single MLS commit, so you're not listed twice.

## What stays on your phone

- **IndexedDB `SliceWyseDB`**: your account, groups, members, expenses, settlements, payment details and the events they were built from.
- **IndexedDB `slicewyse-marmot-<your key>`**: MLS group state.
- **localStorage**: small settings (appearance, whether you dismissed the install card, when you last opened Activity).

Clearing the site's data or uninstalling the app deletes all of it. There is no copy anywhere else, apart from encrypted messages on relays that only group members can read.

**Key backups** use NIP-49 (`ncryptsec`): your secret key, encrypted with your password (scrypt, then XChaCha20-Poly1305). **Group backups** are stored automatically on relays as NIP-44-encrypted kind `30078` events (readable only by your own key), with SHA-256 integrity verification on restore. After restoring your key on a new phone, solo groups are rebuilt automatically and shared groups reconnect via their rejoin key when another member comes online.

**Signing in with an extension (NIP-07) or a signer app (NIP-46, e.g. Amber, nsec.app)** keeps your key in that app; SliceWyse asks it to sign or encrypt.

## Limits of this design

- Relays can see *that* you use SliceWyse, when, and roughly how much, but not what.
- Anyone holding an unexpired invite link can ask to join; any member online will admit them. Share links only with people you mean to invite.
- Someone who has been removed from a group keeps whatever they had already received.
- Groups created by the very first version of the app still use the old design and can't be shared by link.

## Where to look in the code

| Area | Files |
|---|---|
| Group events and checks | `src/v2/sync/GroupEvents.ts`, `src/v2/sync/applyGroupEvent.ts` |
| MLS sync, invites, admitting | `src/v2/sync/MarmotSync.ts`, `src/v2/sync/invites.ts` |
| Relays | `src/v2/sync/PoolNetwork.ts` |
| Saving changes (new vs older groups) | `src/v2/sync/writes.ts` |
| Sign-in, backups | `src/v2/signin.ts`, `src/v2/profile.ts` |
| Screens | `src/v2/ui/` |
