# Security

## Reporting a vulnerability

Please **don't** open a public issue for a security problem. Instead, report it privately through GitHub: go to the repository's **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, and what someone could do with it. You'll get a reply as soon as possible, and credit when it's fixed (unless you'd rather not).

## What's in scope

Anything that could let someone:

- read a group's expenses, names or payment details without being a member;
- join, change or rename a group without a valid invite or membership;
- get hold of someone's secret key or backup password;
- make the app show wrong balances on someone else's phone.

## How SliceWyse protects your data

The design (MLS encryption via Marmot, how invites work, what relays can and can't see) is described in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md). The privacy policy is in [public/privacy.html](public/privacy.html).

## Supported versions

Only the latest release receives security fixes:

- **Web app:** https://gandabherunda.dpdns.org/SliceWyse/
- **Android app:** latest release APK from [GitHub Releases](https://github.com/TheGandabherunda/SliceWyse/releases) (verify with `SHA256SUMS.txt` and `sbom.cdx.json`)

We aim to acknowledge private reports within a few days and publish fixes in the next release once verified.
