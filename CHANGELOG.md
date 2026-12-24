# Changelog

## 1.1.0

- Songs and sermons in one installation: Einstellungen → „Hörer finden“ (was „Schwerpunkt“)
  takes both, and „Startet mit“ sets which one opens first. Listeners then get a switch in the
  header; switching goes to the sermon (or first song) of the same service. Each mode has its
  own link (`#mode=sermons`), and older links still work. The Verwaltung shows the marking
  status for every enabled mode. Existing installations keep their one mode, without a switch,
  until an admin ticks another. Settings and backups from 1.0.0 still work. Stored as `modes`
  next to `focus`, in the settings and in the published site info.
- Verwaltung: an eye next to „Bearbeiten“ hides a service (e.g. one without a recording, or one
  that should not be listed). Hidden services are left out of the published catalog, the counts,
  the filters and the recording search; they are listed dimmed under a new „Ausgeblendet“
  filter, where the eye shows them again. Recording and time marks stay. Stored as `hidden` on
  the service's recording entry, so backups carry it. Saving a hidden service in the editor
  keeps it hidden and does not publish it.
- Song names are used exactly as stored in ChurchTools. The built-in parsing of one songbook
  naming convention is gone, with the `book` / `number` fields in the published catalog. After
  the update every published service shows as changed until the next publish.
- Plain text items in the Ablauf count as songs only when they start with „Lied“. An unlinked
  item that has just a songbook title needs the kind „Lied“ set in the editor; until then it is
  left out on the next publish, and its time marks stay stored.
- Diagnostics page (`?view=diagnose`): the list of manual questions about menus and rights is gone.
- Diagnostics page: the playback test plays the newest published segment with the jukebox's own
  player. Before, it used a placeholder video and a YouTube script that ChurchTools blocks, so it
  could not pass.
- axios 1.23.0 (advisory GHSA-26pv-57r2-4g6r).

## 1.0.0

First production release.

- Install guide rewritten for production: zips and keys, rights, first setup, YouTube API key
  and quota, updates, backups, troubleshooting ([INSTALL.md](INSTALL.md)).
- Editor guide in German ([docs/anleitung-bearbeiter.md](docs/anleitung-bearbeiter.md)).
- MIT license.
- Editor: every segment from the Ablauf can get its own title and a song from the song
  database (name, songbook, CCLI), e.g. each part of a block the Ablauf only calls by a generic
  name. Stored as `title` / `songId` in the segment's override; backups carry them.
- Verwaltung: entering a recording keeps time marks saved elsewhere.
- Accessibility: song buttons are named by their visible text (voice control works), muted
  text in the light theme meets 4.5:1. axe reports no violations on desktop and phone sizes,
  light and dark.
- Fix: entering a recording or accepting suggestions in the Verwaltung no longer overwrites
  time marks saved in the editor after the Verwaltung was opened.
- Vite 8.4.4 (development server advisory GHSA-p4f5-76q4-ffq7; the zip is not affected).
- The church's time zone is a setting (Einstellungen → „Zeitzone der Gemeinde“), pre-filled with
  the browser's zone, instead of a fixed Europe/Berlin.
- The Verwaltung's quick-start copy of the service list now lives only for the browser session
  and per logged-in person (it used to stay in the browser after logout). A copy left by an
  older version is removed on the next visit.

## 0.x (development)

- 0.7: English and German, two flavours (`jukebox`, `jukebox-sermon`), GitHub release workflow;
  sermon titles from the Ablauf or the YouTube title.
- 0.6: generic name taken from ChurchTools, key `jukebox`, main focus songs or sermons,
  configurable Dienste for band and sermon.
- 0.4–0.5: segment-finder script (suggestions from the audio), loaded into the editor from its
  file.
- 0.3: recording suggestions from the YouTube channel; rough timing suggestions from the
  Ablaufplan.
- 0.2: timing editor (kinds, tags, own segments, splitting, Mitwirkende, hide), backup export
  and import.
- 0.1: read-only jukebox on a published catalog, Verwaltung to build and publish it.
- 0.0: feasibility spike (diagnostics page).
