# Jukebox (ChurchTools extension)

A ChurchTools extension that plays single worship songs, sermons or both as segments of the church's public
YouTube service recordings, using the official embedded YouTube player. Nothing is downloaded
or re-hosted. It runs at `/ccm/jukebox/` on a ChurchTools instance, with the
visitor's own ChurchTools session.

Pages: the jukebox (default), `?view=admin` (Verwaltung: settings, recordings,
publishing, backup), `?view=editor&event=<id>` (timing editor) and `?view=diagnose`
(diagnostics). Install, rights, updates and backups: [INSTALL.md](INSTALL.md). Day-to-day work
for editors (German): [docs/anleitung-bearbeiter.md](docs/anleitung-bearbeiter.md).

## Screenshots

Made with invented demo data (songs, sermons, people and video IDs are made up). The video
area shows a placeholder; in ChurchTools it is the embedded YouTube player.

![The jukebox: a song from a service recording playing, list of songs grouped by service](docs/screenshots/jukebox.png)

| Dark mode | On a phone |
|---|---|
| ![Jukebox in dark mode](docs/screenshots/jukebox-dark.png) | ![Jukebox on a phone](docs/screenshots/jukebox-phone.png) |

| Songs and sermons: the switch, here on sermons | Admin: services and their recordings |
|---|---|
| ![Sermon mode: the switch in the header, sermons with preacher filter](docs/screenshots/jukebox-sermons.png) | ![Admin view: status per service, recording, publish button](docs/screenshots/admin.png) |

![Timing editor: service plan beside the recording, start and end marks per song](docs/screenshots/editor.png)

The editor pre-fills a sermon's title from the YouTube video's title, to shorten as needed:

![Timing editor with a sermon selected and its title pre-filled from the video](docs/screenshots/sermon-editor.png)

Based on [churchtools/extension-boilerplate](https://github.com/churchtools/extension-boilerplate)
(commit aaddfe6).

## Requirements

Node.js 20.19+ or 22.12+, npm.

## Commands

```sh
npm install
npm run dev            # dev server, http://localhost:5173/ccm/jukebox/
npm test               # Vitest
npm run lint           # ESLint
npm run format         # Prettier, rewrites files (format:check only reports)
npm run build          # type check + build into dist/
npm run deploy         # build + zip into releases/ (index.html at the zip root)
npm run deploy:folder  # same, but files inside a dist/ folder in the zip
npm run release        # build every flavour (extension.config.json) into releases/<key>-v<version>.zip
```

CI runs the type check, lint, `format:check`, the tests and the build on every pull request. The
commit that first applied Prettier is listed in `.git-blame-ignore-revs`; GitHub skips it in blame,
local git does after `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

## Tests

`npm test` runs all Vitest tests: unit tests in Node, page tests (`// @vitest-environment jsdom`)
for the jukebox, the editor, the Verwaltung and the YouTube player. Page tests use the fakes in
`src/test-support/fakes.ts` (ChurchTools API, KV store) and a stubbed player, so they need no
network. Every test states what it guarantees in a JSDoc block above it:

```ts
/**
 * Claim: <the behaviour this test guarantees>
 * Checks: <what the assertions look at>
 */
```

Known bugs are kept as `it.fails(...)` with a `Known bug:` line; when one is fixed, the test
starts failing and is turned into a normal `it`. The segment finder has its own tests:
`cd tools/segment-finder && python -m pytest tests`.

## Layout

- `src/main.ts`: picks the view (jukebox, admin, editor, diagnose).
- `src/modes.ts`: the modes listeners can switch between (songs, sermons), with their wording.
- `src/jukebox/`: the listeners' jukebox (`app.ts` is the page).
- `src/catalog/`: builds the published catalog (services with segments) from ChurchTools data.
- `src/store/`: the extension's key-value store (`catalog`, `recordings`, `settings`).
- `src/admin/`: the admin view, the timing editor, YouTube link parsing.
- `src/youtube/`: channel video list via the YouTube Data API and the recording suggestions.
- `src/diagnose/`: the diagnostics page (`?view=diagnose`).
- `data/import/` (git-ignored, not in the repo): optional private data for the
  segment finder's `--prototype` mode and its accuracy tests.

## Configuration

**Build settings: `extension.config.json`.**

```json
{
    "key": "jukebox", "name": "Jukebox", "focus": "songs",
    "flavours": [
        { "key": "jukebox", "name": "Jukebox", "focus": "songs" },
        { "key": "jukebox-sermon", "name": "Sermon Jukebox", "focus": "sermons" }
    ]
}
```

- `key`: the extension's short name ("shorty") in ChurchTools. It must equal the key the
  extension is installed under; it becomes the URL path (`/ccm/<key>/`), is baked into the asset
  paths, names the release zip and finds the extension's key-value module. Lowercase letters,
  digits and `-`. A different key is a different extension with its own, empty data store.
- `name`: the name shown until ChurchTools has answered, and the `<title>` of `index.html`
  (what link previews show). In ChurchTools, the name the admin gives the extension (the one
  in the top menu) replaces it everywhere on the page: header, tab title, start heading.

- `focus`: the default mode (`songs` | `sermons`) until the admin chooses in Einstellungen.
- `flavours`: the builds `npm run release` makes, each with its own key, name and default mode. The
  GitHub workflow `.github/workflows/release.yml` runs it on a published release and attaches
  the zips (see INSTALL.md).

`VITE_KEY`, `VITE_APP_NAME` and `VITE_DEFAULT_FOCUS` (environment or `.env`) override them for
one build, e.g. `VITE_KEY=jbox npm run deploy`.

**Language**: English or German, from the ChurchTools page language, else the browser; other
languages get English, unknown gets German. `VITE_LANGUAGE=en|de` forces one. Texts are written
in German in the code (`t('…')`); the English ones are in `src/i18n/en.ts`, and a test checks
that every `t()` text has an English entry with the same `{placeholders}`.

**Modes** (songs, sermons) are a runtime setting (Verwaltung → Einstellungen → „Hörer finden“).
They decide which segments listeners see and how the page words things; with more than one,
listeners get a switch in the header, and `#mode=<id>` links to a mode. All modes share
settings, recordings, time marks, catalog, rights and backup. The choice is published to
listeners as one extra value in the `catalog` category
(`{ "type": "site", "focus": <start mode>, "modes": […] }`, `modes` only when there are several),
since listeners can't read the settings.

To add a mode, e.g. for readings, add an entry to `MODE_LIST` in `src/modes.ts` (its segment
kinds and its wording) and the English texts to `src/i18n/en.ts`. The settings, the switch,
links, the status in the Verwaltung and backups pick it up from there.

**Dienste** for band and sermon are runtime settings too (Einstellungen → Dienst Musik /
Dienst Predigt, defaults „Musik“ and „Predigt“), see INSTALL.md.

Copy `.env-example` to `.env` (git-ignored) for local development. See the comments there.

## Local development against a ChurchTools instance

The dev server proxies `/api` to `CT_BASE_URL`. That has three effects:

- **No CORS entry needed.** The browser only talks to `localhost`.
- **Login without a browser session.** The proxy adds `Authorization: Login <CT_LOGIN_TOKEN>`
  to every proxied request, on the server side. The token never reaches browser code and is
  never in `dist/`. Use a test/bot account (e.g. a dedicated bot account), never a personal or
  admin account. The dev server only listens on `localhost`.
- **Safari.** Safari drops `Secure; SameSite=None` cookies on `http://localhost` and blocks
  third-party cookies. The proxy makes cookies first-party and rewrites them for plain HTTP.
  This only matters for cookie sessions (`VITE_DEV_API=direct` or a browser login); the
  token header doesn't need cookies. If you need real HTTPS locally, create a certificate with
  [mkcert](https://github.com/FiloSottile/mkcert) and put it at `.cert/localhost.pem` and
  `.cert/localhost-key.pem` (git-ignored); the dev server then uses `https://localhost:5173`.

Without the proxy (`VITE_DEV_API=direct`), the browser calls the instance directly. Then add
`http://localhost:5173` under *System settings → Integrations → API → Cross-Origin Resource
Sharing* in ChurchTools, and log in to ChurchTools in the same browser.

## API notes

Checked against a ChurchTools instance's OpenAPI spec (`/system/runtime/swagger/openapi.json`,
OpenAPI 3.1, downloaded 2026-11-25):

| Endpoint | In spec | Notes |
|---|---|---|
| `GET /whoami` | yes | Anonymous: 200 with `id: -1`. `?only_allow_authenticated=true`: 401. |
| `GET /permissions/global` | yes | Per-module permissions; custom modules appear as extra keys. |
| `GET /events`, `GET /events/{id}/agenda`, `GET /events/{id}/agenda/songs` | yes | Read by the Verwaltung and the editor. |
| `GET /songs`, `GET /songs/{id}` (`include`) | yes | Read by the Verwaltung and the editor. |
| `/custommodules/...` (KV store) | **no** | Only the schemas (`CustomModule*`) are in the spec. The paths are those of the boilerplate README and work on a real instance (see `src/store/kv.ts`). |

Auth header format `Authorization: Login <token>` is from the spec's security schemes.

## License

[MIT](LICENSE)
