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

Rights for the extension (names as in the permission object, see SPIKE_RESULTS.md):

| Who | Rights |
|---|---|
| Members | `view`; `view custom data` on the category "Katalog" |
| Jukebox admin | additionally `create custom category`; `view custom category`, `view custom data`, `create custom data`, `edit custom data`, `delete custom data` on all three categories (Katalog, Aufnahmen, Einstellungen); plus ChurchTools' own rights to see the services calendar, its Abläufe, the songs and the Dienst "Musik" |

The categories are created on first use by the admin view, so per-category rights can only
be set after step 2.
