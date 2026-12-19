# Installing the Phase-0 spike (for the ChurchTools admin)

Menu names come from the boilerplate ("Admin → Extensions → Upload Extension") and may be
worded differently in our German ChurchTools. Please note the real names in
SPIKE_RESULTS.md.

## What to upload

`releases/lobpreis-jukebox-v0.0.1-<hash>.zip`: `index.html` and `assets/` at the zip root.

If ChurchTools rejects it or the page stays empty/404 after install, try the alternative layout
`releases/lobpreis-jukebox-v0.0.1-<hash>-folder.zip` (everything inside `dist/`) and note
which one worked.

## Steps

1. Log in to https://example.church.tools as admin.
2. Open the extension administration (Admin → Erweiterungen/Extensions) and upload the zip.
3. **Key:** if ChurchTools asks for a key ("shorty"), enter exactly `lobpreis-jukebox`.
   If it assigns or derives a different key, write it down and tell me. The build has the key
   baked into its asset paths (`/ccm/lobpreis-jukebox/assets/...`), so I'll rebuild with that key.
4. Activate/enable the extension if that is a separate step.
5. Open https://example.church.tools/ccm/lobpreis-jukebox/ directly, and also via the menu entry
   if there is one.
6. Note which permissions ChurchTools offers for the extension (permission management, module
   "lobpreis-jukebox" or the extension's name), and who has them by default. Screenshot welcome.

## Test runs

Do each run on the page, then click **„Bericht kopieren“** and paste the text to me
(or into SPIKE_RESULTS.md under "Raw reports").

| Run | Account | Browser | Extra |
|---|---|---|---|
| 1 | admin | desktop Chrome/Edge | In section 1 click „Segment abspielen“. In section 4 click „Zähler +1 schreiben“. |
| 2 | normal member (no extra rights) | desktop, private window | Same clicks. Expect section 4 to fail; that tells us which right is missing. |
| 3 | normal member, after granting the KV rights you find in step 6 | desktop | Same clicks. Note which right made reading work, and which made writing work. |
| 4 | not logged in | private window | Only open the URL. What appears: login page, error, or the page? |
| 5 | member | ChurchTools app (iOS/Android) | Is the extension reachable? Does the video play? |
| 6 | member | phone browser (Safari iOS, Chrome Android) | Does the video play? |

If section 1 says „blocked“ or the page doesn't load at all, also do the DevTools check
described in section 2 („So prüfst du es in DevTools“) and copy the `Content-Security-Policy`
response header of the page.

## Removing it again

The spike creates one data category `spike` with one value. Deleting the extension
(or later just that category) removes it.

# Phase 1: the jukebox (v0.1.x)

Same upload as above (`releases/lobpreis-jukebox-v0.1.0-<hash>.zip`).

**The key is built into the zip.** The page loads its files from `/ccm/<key>/assets/…`, so
the key given in ChurchTools must be the one the zip was built for (default
`lobpreis-jukebox`). For another key, build with `VITE_KEY=<key> npm run deploy`. A wrong key
shows as "MIME type text/html" errors for `assets/index-….js` and an empty page. (The test
instance uses the key `jbox`.) The diagnostics page
is still there at `/ccm/lobpreis-jukebox/?view=diagnose`, so the Phase-0 runs can be done
with this build too.

1. Open `/ccm/lobpreis-jukebox/?view=admin` (or "Verwaltung" in the jukebox header, shown to
   people with "Abläufe sehen" rights) as the jukebox admin.
2. Check "Gottesdienste ab" and "Kalender", then "Einstellungen speichern". On the test
   instance use 2025-01-01, because two prototype services are from 2025.
3. "Zeitmarken aus dem Prototyp importieren" (once). It finds the prototype's songs by
   agenda item id, on the test instance through `data/import/seed-map.json`.
4. Enter missing YouTube recordings per service (link or id; saved at once).
5. "Katalog veröffentlichen". Then open the jukebox as a normal member.

Rights for the extension (names as shown in ChurchTools' Rechtebaum; verified by Admin on
the test instance on 2026-12-19 with a normal member account):

| Who | Rights |
|---|---|
| Members | „view“ (the extension); „Kategorien sehen“ (`view custom category`) and „Daten in Kategorie sehen“ (`view custom data`), each **only on the category „Katalog“** |
| Jukebox admin | additionally `create custom category`; `view custom category`, `view custom data`, `create custom data`, `edit custom data`, `delete custom data` on all three categories (Katalog, Aufnahmen, Einstellungen); plus ChurchTools' own rights to see the services calendar, its Abläufe, the songs and the Dienst "Musik" |

The categories are created on first use by the admin view, so per-category rights can only
be set after step 2.

# Phase 2: timing editor and backup (v0.2.x)

Same upload and key rules as Phase 1 (`releases/lobpreis-jukebox-v0.2.0-<hash>.zip`). No new
rights: the editor uses the jukebox admin's rights above.

## Timing a service

1. In the Verwaltung, click **„Details bearbeiten“** next to a service (or open
   `/ccm/lobpreis-jukebox/?view=editor&event=<event id>`).
2. Paste the YouTube recording at the top if it isn't there yet.
3. Pick a song in the Ablaufplan list, play the video, press **S** (or „Start setzen“) where
   the song starts and **E** where it ends. Correct with the ±0.5/1/5 s buttons; „Ab Start“
   and „Vor dem Ende“ play the edges to check them. ↑/↓ moves to the previous/next song,
   Space plays/pauses, ←/→ jumps 5 s (with Shift 1 s).
4. Optional per item: **Art** (Lied, Instrumental, Vortragslied, Predigt, Lesung, or „Kein
   Abschnitt“ to leave it out), **Tags** (comma-separated, e.g. „ostern“) and the
   **Pegel-Ausgleich**. Under **„Mitwirkende“** untick whoever of the Dienst „Musik“ didn't play
   this song; the jukebox's person filter then leaves it out for them.
   **„In der Jukebox ausblenden“** takes a segment out of the jukebox (e.g. sound problems)
   while keeping its timing and details; untick it to bring it back. Any agenda item except headings can be timed; marking an item the
   Ablaufplan doesn't recognise makes it a „Lied“, which can be changed.
5. **Segments that aren't in the Ablauf:** „Abschnitt hinzufügen“ (above the list) adds one,
   e.g. a spontaneous song. Give it a title or pick a song from the database („Lied
   verknüpfen“, so songbook and CCLI come along), set the type and mark it as usual. It is
   placed by its start time.
   **Several pieces in one agenda item** (medley, song + prayer): select the item and click
   „Teilen: weiteren Teil anlegen“. The new part starts where the previous one ends; set its
   end, title or song. The agenda item itself stays the first part.
   Better where it fits: fix the Ablaufplan itself in ChurchTools („Ablaufplan in ChurchTools
   öffnen“ at the top opens the Dienstplan filtered to this service in a new tab, the Ablauf is
   one click from there), then click **„Ablauf neu laden“** in the editor. It picks up the changed items and keeps unsaved marks.
6. **„Speichern und veröffentlichen“** saves the service and updates its catalog entry, so
   members see it after reloading the jukebox. If someone else saved the same service in the
   meantime, the editor says who and when and offers „Trotzdem speichern“.

Only „Lied“ segments appear in the jukebox for now; the other kinds and tags are stored for
the planned views. Timings whose agenda item was deleted (Ablaufplan edited afterwards) are
listed under „Zeitmarken ohne Ablaufpunkt“ to re-assign or remove.

## Backup and restore

Verwaltung → **Sicherung**:

- **„Sicherung herunterladen“** saves one JSON file with everything only the jukebox knows:
  recording, timings, kinds and tags per service, and the settings. The catalog itself is not
  in it; „Katalog veröffentlichen“ rebuilds it.
- **Import:** choose the file; the page shows what would change. „Nur fehlende Gottesdienste
  ergänzen“ never touches existing services; „Gottesdienste aus der Datei überschreiben“ makes
  the file win for the services it contains (others stay). Then „Import ausführen“ and
  „Katalog veröffentlichen“.
- After reinstalling the extension (new key or emptied store): open the Verwaltung once so the
  categories exist, set the category rights, import, publish.

Event ids are per ChurchTools instance, so a backup only fits the instance it came from.

# Phase 3: recording suggestions (v0.3.x)

Same upload and key rules (`releases/lobpreis-jukebox-v0.3.0-<hash>.zip`). No new ChurchTools
rights. Needs a YouTube Data API key once:

1. In the [Google Cloud Console](https://console.cloud.google.com/apis/credentials), in a
   project with "YouTube Data API v3" enabled, create (or reuse) an API key.
2. Edit the key: "Application restrictions" → "Websites", add
   `https://example-test.church.tools/*` and `https://example.church.tools/*`;
   "API restrictions" → only "YouTube Data API v3".
3. Verwaltung → **Aufnahmen finden**: enter the channel (`@handle`, channel id or channel
   link) and the key, then "Speichern". The key is stored in the category „Einstellungen“
   (admins only) and is never written into a backup file.

From then on the Verwaltung looks for recordings whenever it opens and a service has none:
each suggestion shows the video title, why it matched and how sure it is, with
„Übernehmen“; „Alle sicheren Vorschläge übernehmen“ takes every "sicher" one at once.
Publish as before (or save the service in the editor).

**Quota and cost.** The YouTube Data API is free; Google gives each project 10,000 units a
day, and no billing account is needed. A lookup reads the channel (1 unit), its uploads list
(1 unit per 50 videos) and the video details (1 unit per 50 videos). It never uses the
expensive search (`search.list`, 100 units). It reads back only to the oldest service that
still has no recording, so one lookup costs about 3–5 units, and it runs only when the
Verwaltung opens and a service lacks a recording, or on "Aufnahmen suchen". Even hundreds of
page opens a day stay far below the limit. If the quota ever runs out, the page says so and
the search works again the next day (Pacific time); pasting links by hand always works.

**Who can see the key.** It is stored in the category „Einstellungen“, which only jukebox
admins can read, and the browser sends it to Google with each lookup, so an admin could see
it in the developer tools. The website restriction stops other web pages from using it. A
script outside a browser could fake the website, but the worst it can do is use up the day's
quota; it can't cost money or touch the channel. If that ever happens, create a new key in
the Cloud Console and enter it in the Verwaltung.

## Rough timing suggestions in the editor

In „Details bearbeiten“, **„Fehlende Marken grob vorschlagen“** fills start and end of every
segment without a timing from the Ablaufplan's planned times. Best: mark the first song
exactly first, then click it; the others are placed relative to it. Without any mark, the live
stream's start is used (needs the YouTube key above; 1 quota unit). Each suggestion shows as
„Vorschlag“ and must be checked before saving: listen, correct with S/E or the nudge buttons,
or click „Vorschlag passt“. „Ungeprüfte Vorschläge verwerfen“ removes the rest.

# Segment-Finder: suggestions from the audio (local script)

`tools/segment-finder` (see its README) finds the songs in a recording on your PC. With
`--upload` it writes its marks into a fourth category **„Vorschläge“** (shorty `suggestions`),
one value per service; nothing goes live from there. In the editor the status line says when
suggestions exist, and **„Fehlende Marken vorschlagen“** fills them in as suggestions to check
(„Vorschlag passt“) before saving. Segments that already have a mark are never touched.

Rights: the script runs with the login token in `tools/segment-finder/.env` (`CT_TOKEN`). That
user needs `view custom category` and `view custom data` on „Aufnahmen“, plus `create custom
category` once (the script creates „Vorschläge“) and `view/create/edit custom data` on
„Vorschläge“. The jukebox admin's account has all of these; give the admin the same rights on
„Vorschläge“ so the editor can read it.

Typical use for past services: enter each service's recording in the Verwaltung (or „Alle
sicheren übernehmen“), then on the PC run `python find_segments.py --all --upload`. It
processes every service with a recording and no marks yet, and skips those already done.
