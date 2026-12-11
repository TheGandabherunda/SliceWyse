# SliceWyse

**Split bills with friends. Nobody in the middle.**

SliceWyse keeps track of who owes whom, like Splitwise, but there's no company server. Your phones sync with each other over [Nostr](https://nostr.com), an open network, and every group is end-to-end encrypted before anything leaves your phone. It's free and has no ads, accounts or tracking.

**Try it:** https://gandabherunda.dpdns.org/SliceWyse/

> **Status: test version (0.9).** It works end to end and is ready for real use with friends, but expect rough edges. See [Known limitations](#known-limitations).

---

## Install it on your phone

SliceWyse is a web app you install from the browser (a PWA). There's no app store, and once installed it works offline.

- **Android (Chrome):** open the link, tap **⋮** → **Add to Home screen** (or **Install app**).
- **iPhone (Safari):** open the link, tap **Share** → **Add to Home Screen**.
- **Desktop (Chrome / Edge):** click the install icon in the address bar.

It updates itself: the next time you open it after a new version is published, you get the new one.

## What you can do

- **Groups:** create a group for a trip, a flat or a dinner, and invite people with a link or QR code. They can join even if you're offline. Anyone in the group can rename it.
- **Add expenses:** use the keypad, pick who paid (one person or several) and the date, and split it **equally**, by **exact amounts**, **percentages**, **shares**, or **adjust** someone's part up or down.
- **Expense details:** tap an expense to see who paid, who's in it and each person's share, then edit or delete it.
- **Any currency:** balances are kept per currency and never mixed.
- **See who owes whom:** each group shows your balance and a Balances view (total spent, each person's share and what they paid).
- **Settle up:** record a full or part payment. **Pay with UPI** opens your UPI app for rupee balances; otherwise use the payment link a friend has shared.
- **Friends and activity:** see what you owe each friend across all groups and settle it in one go. The Activity tab shows what changed, day by day.
- **Your account, your way:** start in ten seconds with no email or phone number, or sign in with your own Nostr key, a browser extension (NIP-07) or a remote signer like Amber or nsec.app (NIP-46).
- **Backups:** make a password-protected backup to move to a new phone, then rejoin your groups.
- **Looks:** terracotta or teal, light or dark, or match your phone.

## How it works

```
 your phone ──┐                                      ┌── friend's phone
  (encrypts)  ├──▶  public Nostr relays (nos.lol, …) ──▶┤  (decrypts)
              │      only see scrambled messages      │
 other phone ─┘                                      └── other phone
```

- **No server of our own.** The app is static files on GitHub Pages. Everything you do runs on your phone and is stored there (IndexedDB).
- **Relays only pass messages along.** Phones exchange messages through public Nostr relays run by other people. By default these are `wss://nos.lol`, `wss://relay.primal.net` and `wss://offchain.pub`.
- **Groups are encrypted with MLS** (Messaging Layer Security), via the [Marmot](https://github.com/marmot-protocol/marmot) protocol for Nostr. Only members of a group can read its expenses, names and payment details. Relays see an anonymous key, timing and message size, but not the contents.
- **Invites without anyone waiting online.** The invite secret lives only in the part of the link after `#`, which browsers never send to a server. The joiner publishes a request, and any member who's online can admit them; every member can admit people. The joiner only accepts a welcome that matches the request it made and the group named in the link.
- **New phone?** Restore your backup, open a fresh invite link from someone in the group, and your old phone is swapped out for the new one in a single step.

The full privacy policy is in [`public/privacy.html`](public/privacy.html) and is shown in the app: https://gandabherunda.dpdns.org/SliceWyse/privacy.html

## Known limitations

- **Joining can occasionally stall.** If it does, reopen the app on both phones. It usually completes in about 15 seconds.
- **Signer apps (Amber, nsec.app)** have only been tested with a simulated signer so far. They may ask you to approve several steps while joining a group.
- **Name changes** only show on your own phone. Others keep the name you had when you joined.
- **Groups made with the earliest version** of the app can't be shared by invite link.
- **First load is about 1.2 MB,** because older code is still included. It's cached after that.
- There's no in-app way yet to leave a group or choose your own relays.

---

## For developers

### Run it locally

You need Node.js 20 or newer (CI uses 20).

```bash
git clone https://github.com/TheGandabherunda/SliceWyse.git
cd SliceWyse
npm install
npm run dev          # http://localhost:5173
```

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Production build into `dist/` (includes the offline service worker) |
| `npm run preview` | Serve the production build locally |
| `npm run check` | Svelte and TypeScript type checks |
| `npm run test` | Unit and integration tests (Vitest). They never touch the network. |
| `npm run lint` / `npm run format` | ESLint / Prettier check |

Some tests talk to a real public relay. They're off by default; turn them on like this:

```bash
RUN_RELAY_TESTS=1 RELAYS=wss://nos.lol npx vitest run tests/integration/v2-invite-real-relay.test.ts
```

### Handy URL flags

| Flag | Effect |
|---|---|
| `?demo` | Loads sample groups (dev server only, never in the published build) |
| `?theme=dark` / `?theme=light` | Forces a colour scheme (dev server only) |
| `?palette=teal` / `?palette=terracotta` | Forces an accent colour (dev server only) |
| `?relay=ws://localhost:7777` | Uses this relay instead of the defaults, for testing against a local relay (dev server only) |
| `?open=add` / `?open=settle` | Opens the Add expense or Settle up screen straight away (dev server only) |

### Project layout

```
src/
  main.ts            app entry
  v2/                current app
    ui/              screens (Welcome, Home, Group, Add expense, Settle up, Friends, Activity, You) and components
    sync/            Marmot/MLS group sync, relay pool, invites, routing of writes
    theme/           design tokens (colours, type, spacing), light and dark
    signin.ts        local key, NIP-07 extension, NIP-46 remote signer
    profile.ts       name, UPI ID / payment link, backups
  domain/, infrastructure/, …   the earlier design (still used by groups created before Marmot)
public/              icons, privacy.html
tests/               unit, integration, property and end-to-end tests
```

The design in more detail (group events, what goes over the network, invites, what's stored on the phone) is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

### Publishing

Every push to `main` runs GitHub Actions: type checks, tests, then a build that's published to GitHub Pages at https://gandabherunda.dpdns.org/SliceWyse/. There's nothing else to host.

### Built with

[Svelte 5](https://svelte.dev) · [TypeScript](https://www.typescriptlang.org) · [Vite](https://vite.dev) with [vite-plugin-pwa](https://vite-pwa-org.netlify.app) · [marmot-ts](https://github.com/marmot-protocol/marmot-ts) (MLS over Nostr) · [nostr-tools](https://github.com/nbd-wtf/nostr-tools) · [applesauce](https://github.com/hzrd149/applesauce) · [Dexie](https://dexie.org) (IndexedDB) · [Zod](https://zod.dev) · [Lucide](https://lucide.dev) icons · [Fraunces](https://fonts.google.com/specimen/Fraunces) and [Inter](https://rsms.me/inter/) fonts (SIL Open Font License, bundled locally) · tested with [Vitest](https://vitest.dev) and [Playwright](https://playwright.dev)

## Contributing

Bug reports and ideas are welcome: [open an issue](https://github.com/TheGandabherunda/SliceWyse/issues). For code, see [CONTRIBUTING.md](CONTRIBUTING.md), and please run `npm run check` and `npm run test` before sending a pull request.

## License

SliceWyse is free software, licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0). You can use, study, change and share it. If you run a changed version for other people, for example as a website, you must share your changes under the same licence.

---

Made with ♥ by [TheGandabherunda](https://gandabherunda.dpdns.org)
