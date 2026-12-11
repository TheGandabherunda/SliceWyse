# Contributing to SliceWyse

Thanks for helping. Bug reports and ideas are just as welcome as code: [open an issue](https://github.com/TheGandabherunda/SliceWyse/issues). For security problems, see [SECURITY.md](SECURITY.md) instead.

## Making a change

1. Fork the repository and create a branch (`git checkout -b fix/short-description`).
2. `npm install`, then `npm run dev` to work on it.
3. Before opening a pull request, make sure these pass:
   ```bash
   npm run check
   npm run test
   npm run lint
   ```
4. Test on a phone-sized screen, in light and dark mode. Most people use SliceWyse on Android.
5. Open a pull request saying what changed and why.

How the app syncs and encrypts groups is explained in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Licence

SliceWyse is licensed under the [GNU AGPL-3.0](LICENSE). By contributing, you agree your contribution is licensed the same way.

New dependencies must use a licence compatible with the AGPL-3.0 — for example MIT, BSD, ISC, Apache-2.0, LGPL, GPL-3.0 or AGPL-3.0. Fonts must be free and open (e.g. SIL Open Font License) and bundled with the app rather than loaded from a third-party server.
