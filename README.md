<div align="center">

<img src="public/logo.svg" alt="SliceWyse logo" width="80" height="80" />

# SliceWyse

**Split expenses with friends — privately, with no account and no server.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0--or--later-c4623f.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/TheGandabherunda/SliceWyse?include_prereleases&color=2f6f68)](https://github.com/TheGandabherunda/SliceWyse/releases)
[![Platform](https://img.shields.io/badge/platform-Web%20PWA%20%7C%20Android%207%2B-4f463d.svg)](#install)

[Open the app](https://gandabherunda.dpdns.org/SliceWyse/) · [Download APK](https://github.com/TheGandabherunda/SliceWyse/releases) · [How it works](docs/HOW-IT-WORKS.md) · [Privacy](public/privacy.html) · [Security](SECURITY.md)

</div>

---

SliceWyse is a free, open-source app for sharing costs with friends, flatmates, and travel groups. Track who paid, who owes whom, and how to settle up — like Splitwise, without sending your data through a company's servers. Groups sync directly between members' devices over [Nostr](https://nostr.com), and every group is end-to-end encrypted with [MLS](https://www.rfc-editor.org/rfc/rfc9420).

## Features

| | |
|---|---|
| **Groups & offline invites** | Create groups for trips, flats, dinners, or regular bills. Share short invite links or QR codes — friends can join even while you're offline. |
| **Flexible splits** | Split equally, by exact amounts, percentages, or shares, or adjust one person's part. Record expenses paid by multiple people. |
| **Clear balances & stats** | See simplified settlements and per-group or per-friend totals, plus spending stats and activity history. |
| **Fast settle-up** | Record full or partial payments, open one-tap UPI deep links, or share custom HTTPS payment links. |
| **Multiple currencies** | Every currency is tracked separately so balances are never mixed. |
| **Offline-first** | Add expenses anywhere; changes queue in an outbox and sync when you're back online. |
| **Your identity, your choice** | Start instantly with a local Nostr key (no email or phone), import an `nsec`, or connect a NIP-07 extension or NIP-46 remote signer (e.g. Amber, nsec.app). |
| **Private profiles & backups** | Pick a display name and avatar shared only inside encrypted groups. Back up your key with NIP-49 (`ncryptsec`); groups sync as encrypted relay backups and export to CSV or JSON. |
| **Themes** | Light, dark, and pitch-black modes in terracotta or teal. |

## Install

Use SliceWyse as a native **Android APK** or install the **Progressive Web App** directly from your browser.

| Platform | How to install |
|---|---|
| **Android** (APK, 7.0+) | Download the latest signed APK from [GitHub Releases](https://github.com/TheGandabherunda/SliceWyse/releases) (also works with [Obtainium](https://obtainium.imranr.dev/)). Verify the download with `SHA256SUMS.txt` and inspect dependencies in `sbom.cdx.json`. |
| **Android** (Chrome PWA) | Open the [web app](https://gandabherunda.dpdns.org/SliceWyse/) and tap **Install app** on the home screen, or use **⋮ → Add to Home screen**. |
| **iPhone / iPad** (Safari) | Open the [web app](https://gandabherunda.dpdns.org/SliceWyse/), tap **Share**, then **Add to Home Screen**. |
| **Desktop** (Chrome, Edge) | Click the install icon in the address bar. |

The PWA opens full-screen, works offline, and updates automatically.

## How it works

```text
  Your device                 Nostr relays                  Friend's device
 ┌────────────┐   encrypted   ┌────────────┐   encrypted    ┌────────────┐
 │ SliceWyse  │ ────────────▶ │  nos.lol,  │ ─────────────▶ │ SliceWyse  │
 │ (MLS/NIP)  │ ◀──────────── │  primal, … │ ◀───────────── │ (MLS/NIP)  │
 └────────────┘               └────────────┘                └────────────┘
```

- **No backend.** The app is static files (or a self-contained Android APK). Everything runs and persists locally on your device.
- **Relays only relay.** Devices exchange messages via independent public Nostr relays (`nos.lol`, `relay.primal.net`, `offchain.pub`, `nostr.mom`, and `relay.snort.social` by default — configurable in **Settings → Connection**).
- **End-to-end encrypted groups.** Each group is an MLS group using the [Marmot](https://github.com/marmot-protocol/marmot) protocol. Only members can read expenses, names, avatars, and payment details.
- **Invites that work offline.** Short invite links (`#/j/1…`) keep the secret in the URL fragment (never sent to a server) and publish encrypted details signed by a one-time key. Any online member can admit a newcomer. Legacy `#/join/…` links remain supported.
- **Automatic encrypted backups.** Your groups are backed up to relays encrypted to your own account key (verified with SHA-256 on restore), so solo groups rebuild and shared groups reconnect via rejoin keys on a new device.

For protocol details, event schemas, and local storage layout, see [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Privacy & Security

- **Zero collection:** no accounts, analytics, ads, trackers, or third-party font CDNs (Fraunces and Inter are bundled locally).
- **Web hardening:** strict Content-Security-Policy (`script-src 'self'`, no `'unsafe-eval'`), `no-referrer`, and CSV formula neutralization on exports.
- **Android hardening:** `android:allowBackup="false"` with explicit cloud/device-transfer exclusions, scoped `FileProvider` cache with startup cleanup, R8 release minification, and zero Google Play Services / Firebase dependencies.
- **Protocol hardening:** signature and timestamp checks on join requests, NIP-42 relay auto-auth restricted to user-configured relays, cross-group snapshot isolation, and bounded NIP-49 scrypt parameters.
- **What relays see:** your public key (or one-time invite key), message timing and approximate size, group routing tags, and your IP address — never plaintext contents.

See the [privacy policy](public/privacy.html), [SECURITY.md](SECURITY.md), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Development

**Requirements:**
- **Node.js 22.18+** (for web dev, linting, tests, and builds)
- **JDK 21** + **Android SDK (API 36)** (only for native Android Gradle builds)

```bash
git clone https://github.com/TheGandabherunda/SliceWyse.git
cd SliceWyse
npm install
npm run dev
```

| Command | Description |
|---|---|
| `npm run dev` | Start the dev server with hot reload |
| `npm run build` | Build production web assets into `dist/` with offline service worker |
| `npm run build:android` | Build Android-mode bundle and run `cap sync android` |
| `npm run preview` | Serve the production build locally |
| `npm run check` | Type-check Svelte and TypeScript |
| `npm run test` | Run unit, integration, and property tests (Vitest, offline) |
| `npm run lint` | Lint with ESLint |
| `npm run format` | Check formatting with Prettier |
| `npm run check:all` | Run typecheck, lint, Vitest, Playwright, web-build check, and build |

End-to-end tests use Playwright (`npx playwright test`). Live public-relay integration tests are opt-in:

```bash
RUN_RELAY_TESTS=1 RELAYS=wss://nos.lol npx vitest run tests/integration/v2-invite-real-relay.test.ts tests/integration/v2-real-relay.test.ts
```

During development (`npm run dev`), URL query flags `?demo`, `?theme=dark|black|light`, `?palette=teal|terracotta`, and `?relay=ws://localhost:7777` are available (disabled in production builds).

### Project structure

```text
src/
├── main.ts              App entry point (imports cspConfig.ts first)
├── cspConfig.ts         Enables Zod jitless mode for strict CSP compliance
├── native-android.ts    Android-only hooks (Back gesture, Share, SaveFile, cache cleanup)
├── v2/
│   ├── ui/              Screens, components, and avatars
│   ├── sync/            Marmot/MLS sync, relays, invites, and encrypted backups
│   ├── theme/           Design tokens: color, type, and spacing
│   ├── signin.ts        Sign-in: local key, NIP-07, NIP-46
│   ├── profile.ts       Name, payment details, and NIP-49 key backup
│   └── export.ts        CSV and JSON exports
├── domain/              Entities, event schemas, debt simplification, split math
└── infrastructure/      Dexie/IndexedDB database and identity service
android/                 Capacitor 8 Android project (SaveFilePlugin, API 36, R8)
fastlane/                Android store metadata and changelog (en-US)
tests/                   Unit, integration, property-based, and Playwright E2E tests
docs/                    Protocol and design documentation
```

### Built with

[Svelte 5](https://svelte.dev) · [TypeScript](https://www.typescriptlang.org) · [Vite](https://vite.dev) & [vite-plugin-pwa](https://vite-pwa-org.netlify.app) · [Capacitor 8](https://capacitorjs.com) · [marmot-ts](https://github.com/marmot-protocol/marmot-ts) · [nostr-tools](https://github.com/nbd-wtf/nostr-tools) · [Dexie](https://dexie.org) · [Zod](https://zod.dev) · [fflate](https://github.com/101arrowz/fflate) · [Fraunces](https://fonts.google.com/specimen/Fraunces) & [Inter](https://rsms.me/inter/) (OFL-1.1) · [Vitest](https://vitest.dev) & [Playwright](https://playwright.dev)

### CI & Releases

- **Web (`deploy.yml`):** Every push to `main` runs `npm ci`, `npm audit --omit=dev`, typecheck, lint, tests, and publishes `dist/` to GitHub Pages.
- **Android (`release-android.yml`):** Pushing a `v*` tag matching `package.json` builds, R8-minifies, and signs the APK using a deterministic `versionCode`, then publishes it with `SHA256SUMS.txt` and a CycloneDX SBOM (`sbom.cdx.json`). All GitHub Actions are pinned to commit SHAs.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request. To report a security issue, follow [SECURITY.md](SECURITY.md) rather than opening a public issue.

## License

SliceWyse is free software, licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (`AGPL-3.0-or-later`). Third-party licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

<div align="center">

Made with ♥ by [TheGandabherunda](https://gandabherunda.dpdns.org)

</div>
