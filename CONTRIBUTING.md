# Contributing to Chips Sound

Thanks for helping. Bug reports, translations and pull requests are all welcome.

- **Bugs and ideas:** open an issue at https://github.com/osmanndmrc/chips-sound/issues. For audio problems, say which microphones/receivers were connected, their sample rates (shown under each device), and the macOS version.
- **Code:** fork, branch, and open a pull request against `main`. CI runs the type-check, the web build, the locale check and the Rust tests.

## Translating

Every piece of interface text lives in one JSON file per language in [`src/locales/`](src/locales). The app finds new files on its own and lists them in **Settings › Language**; no code changes are needed.

1. Copy `src/locales/en.json` to `src/locales/<code>.json`, where `<code>` is the language's [BCP 47 code](https://www.w3.org/International/articles/language-tags/) (`de`, `es`, `pt-BR`, `zh-Hans`…).
2. Fill in `_meta`:
   ```json
   "_meta": { "name": "German", "nativeName": "Deutsch", "authors": ["Your Name"] }
   ```
3. Translate the values. Keep the keys as they are.
   - Keep `{placeholders}` exactly as written: `"Speaker {n}"` → `"Sprecher {n}"`.
   - `<b>…</b>` and `<br>` may stay or move, but nothing else is allowed as markup.
   - Some values are **plural objects**. Use the forms your language needs (`zero`, `one`, `two`, `few`, `many`, `other`, as defined by [CLDR](https://cldr.unicode.org/index/cldr-spec/plural-rules)); `other` is required. Turkish only needs `other`; English needs `one` and `other`; Polish needs `one`, `few`, `many`, `other`.
   - Untranslated keys may be left out: the app shows English for them and Settings shows how complete the translation is.
4. Check it: `node scripts/check-locales.mjs`
5. See it: `npm install && npm run dev`, open http://localhost:1420 (a browser demo with synthetic audio), then pick your language in Settings.
6. Open a pull request named `i18n: <Language>`.

To improve an existing translation, edit its file the same way.

## Building

Requirements: macOS 12+, [Rust](https://rustup.rs) (stable), Node.js 20+.

```sh
npm install
npm run tauri dev     # run the app with live reload
npm run tauri build   # build Chips Sound.app and a DMG into src-tauri/target/release/bundle
```

`npm run dev` alone runs the interface in a browser against a synthetic demo engine, which is handy for UI and translation work.

Project layout:

| Path | What |
| --- | --- |
| `src/` | Interface (TypeScript, no framework) |
| `src/locales/` | Translations |
| `src-tauri/src/audio/` | Capture engine, alignment, cleanup DSP, playback (Rust) |
| `site/` | Landing page for chips.papership.digital |

## Releasing (maintainers)

1. Bump `version` in `src-tauri/tauri.conf.json` and `package.json` (they must match).
2. Commit, then `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. The Release workflow builds a universal app, signs the update bundle with the `TAURI_SIGNING_PRIVATE_KEY` secret and publishes the GitHub Release with `latest.json`. Installed apps see the update in Settings › Updates.

The updater's private key must never be committed. If it is lost, already installed copies cannot be updated automatically.

## License

By contributing you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
