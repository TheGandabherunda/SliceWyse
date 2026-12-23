<div align="center">

<img src="public/logo.svg" alt="" width="72" height="72" />

# SliceWyse

**Split expenses with friends — privately, with no account and no server.**

[Open the app](https://gandabherunda.dpdns.org/SliceWyse/) · [How it works](docs/HOW-IT-WORKS.md) · [Privacy](public/privacy.html) · [Report a bug](https://github.com/TheGandabherunda/SliceWyse/issues)

</div>

---

SliceWyse is a free, open-source app for sharing costs with friends, flatmates and travel groups. It keeps track of who paid, who owes whom and how to settle up, like Splitwise, but your data never passes through a company's servers. Groups sync directly between members' devices over [Nostr](https://nostr.com), and every group is end-to-end encrypted with [MLS](https://www.rfc-editor.org/rfc/rfc9420).

## Features

- **Groups for anything:** trips, flats, dinners or regular expenses. Invite people with a link or QR code; they can join even while you're offline.
- **Flexible splits:** split equally, by exact amounts, percentages or shares, or adjust one person's part. Record expenses paid by more than one person.
- **Clear balances:** see what you owe and are owed in each group and with each friend. Tap any expense for the full breakdown.
- **Settle up quickly:** record full or partial payments, pay through UPI in one tap, or share a payment link.
- **Multiple currencies:** each currency is tracked separately, so balances are never mixed.
- **Works offline:** add expenses anywhere; changes sync when you're back online.
- **Your identity, your choice:** start in seconds with no email or phone number, or sign in with an existing Nostr key, a browser extension (NIP-07) or a remote signer such as Amber or nsec.app (NIP-46).
- **Encrypted backups:** move to a new device with a password-protected backup.
- **Light and dark themes**, in terracotta or teal.

## Install

SliceWyse is a progressive web app: install it from your browser, with no app store needed.

| Platform | Steps |
|---|---|
| **Android** (APK) | Download the latest signed APK from [GitHub Releases](https://github.com/TheGandabherunda/SliceWyse/releases) and verify it against `SHA256SUMS.txt`. |
| **Android** (Chrome PWA) | Open the app and tap **Install app** on the home screen, or use **⋮ → Add to Home screen**. |
| **iPhone / iPad** (Safari) | Open the app, tap **Share**, then **Add to Home Screen**. |
| **Desktop** (Chrome, Edge) | Click the install icon in the address bar. |

Once installed, SliceWyse opens full-screen, works offline and updates itself automatically.

## How it works

```text
  Your device                 Nostr relays                  Friend's device
 ┌────────────┐   encrypted   ┌────────────┐   encrypted    ┌────────────┐
 │ SliceWyse  │ ────────────▶ │  nos.lol,  │ ─────────────▶ │ SliceWyse  │
 │ (encrypts) │ ◀──────────── │  primal, … │ ◀───────────── │ (decrypts) │
 └────────────┘               └────────────┘                └────────────┘
```

- **No backend.** The app is a set of static files. Everything runs on your device, and your data is stored there.
- **Relays only relay.** Devices exchange messages through public Nostr relays run by independent operators. By default these are `nos.lol`, `relay.primal.net`, `offchain.pub`, `nostr.mom` and `relay.snort.social`.
- **End-to-end encrypted groups.** Each group is an MLS group, built on the [Marmot](https://github.com/marmot-protocol/marmot) protocol for Nostr. Only members can read a group's expenses, names and payment details.
- **Invites that don't need you online.** The invite secret stays in the part of the link browsers never send to a server. Any member who's online can admit the person you invited.

The full design (group events, what relays can see, invites and local storage) is described in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Privacy

SliceWyse collects nothing. There are no accounts, analytics, ads or trackers, and fonts are bundled with the app rather than loaded from a third party. Relays see only encrypted messages, an anonymous public key and timing. See the [privacy policy](public/privacy.html) for details.

## Development

**Requirements:** Node.js 20 or later.

```bash
git clone https://github.com/TheGandabherunda/SliceWyse.git
cd SliceWyse
npm install
npm run dev
```

| Command | Description |
|---|---|
| `npm run dev` | Start the development server with hot reload |
| `npm run build` | Build for production into `dist/`, including the offline service worker |
| `npm run preview` | Serve the production build locally |
| `npm run check` | Type-check Svelte and TypeScript |
| `npm run test` | Run unit and integration tests (Vitest); they never use the network |
| `npm run lint` | Lint with ESLint |
| `npm run format` | Check formatting with Prettier |

End-to-end tests use Playwright (`npx playwright test`). Tests against a live public relay are opt-in:

```bash
RUN_RELAY_TESTS=1 RELAYS=wss://nos.lol npx vitest run tests/integration/v2-invite-real-relay.test.ts
```

During development, add `?demo` to the URL to load sample groups, or `?theme=dark` to preview the dark theme.

### Project structure

```text
src/
├── main.ts              App entry point
├── v2/
│   ├── ui/              Screens and components
│   ├── sync/            Encrypted group sync (Marmot/MLS), relays and invites
│   ├── theme/           Design tokens: colour, type and spacing
│   ├── signin.ts        Sign-in: local key, NIP-07, NIP-46
│   └── profile.ts       Name, payment details and backups
├── domain/              Expenses, groups, settlements and split calculations
└── infrastructure/      Local database and identity
tests/                   Unit, integration, property-based and end-to-end tests
docs/                    Design documentation
```

### Built with

[Svelte 5](https://svelte.dev) · [TypeScript](https://www.typescriptlang.org) · [Vite](https://vite.dev) and [vite-plugin-pwa](https://vite-pwa-org.netlify.app) · [marmot-ts](https://github.com/marmot-protocol/marmot-ts) · [nostr-tools](https://github.com/nbd-wtf/nostr-tools) · [Dexie](https://dexie.org) · [Zod](https://zod.dev) · [Fraunces](https://fonts.google.com/specimen/Fraunces) and [Inter](https://rsms.me/inter/) (SIL Open Font License) · [Vitest](https://vitest.dev) and [Playwright](https://playwright.dev)

### Deployment

Every push to `main` is type-checked, tested and built by GitHub Actions, then published to GitHub Pages.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. To report a security issue, follow [SECURITY.md](SECURITY.md) rather than opening a public issue.

## License

SliceWyse is free software, licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later).

---

<div align="center">

Made with ♥ by [TheGandabherunda](https://gandabherunda.dpdns.org)

</div>
