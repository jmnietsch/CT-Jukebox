# Installing and running the Jukebox (for the ChurchTools admin)

This guide covers a production installation: upload, rights, first setup, updates and
backups. How to time services day to day is in the German editor guide
[docs/anleitung-bearbeiter.md](docs/anleitung-bearbeiter.md). Menu names below are those of a
German ChurchTools; an English one words them differently.

> ChurchTools extensions are a prototype feature. ChurchTools may change the extension API or
> ask for data to be migrated when extensions launch officially. Keep a recent backup (see
> [Backups](#backups)) so a reinstall costs minutes, not the timing work.

## 1. Pick the zip

Each [GitHub release](https://github.com/jmnietsch/ct-jukebox/releases) has two zips. They differ only in the key, the fallback
name and what listeners find at first. The Verwaltung can change that later, so one zip is enough
for songs, sermons or both.

| Zip | Key to install under | Listeners find at first |
| --- | --- | --- |
| `jukebox-v<version>.zip` | `jukebox` | songs |
| `jukebox-sermon-v<version>.zip` | `jukebox-sermon` | sermons |

For songs and sermons together, install one of them and tick both in the Einstellungen (step 4).
Both zips can also run side by side on one instance, but then each has its own data and setup.
There is no merge of the two yet: importing one's backup into the other takes whole services, so
for a service timed in both, one side's time marks have to be entered again.

**The key is built into the zip.** The page loads its files from `/ccm/<key>/assets/…`, so
the key entered in ChurchTools must be exactly the zip's key. A wrong key shows as an empty
page with "MIME type text/html" errors for `assets/index-….js` in the browser console. For
another key, build it yourself: `VITE_KEY=<key> npm run deploy` (see [README](README.md)).

## 2. Upload

1. Your account needs the global right to manage extensions (Administration → Rechte, near the
   bottom of the tree).
2. Administration → Erweiterungen → upload the zip, key as in the table above, name as you
   like. The name you give here is what the page shows (header, browser tab); rename it there
   any time, no rebuild needed.
3. Open `https://<your-instance>/ccm/jukebox/`. As admin you see an empty jukebox with a link
   to the **Verwaltung**.

## 3. Rights

The **Verwaltung** link is shown to everyone who may read Ablaufpläne in ChurchTools
(`churchservice` → „Abläufe sehen“). The extension's data categories are created the first time
a jukebox admin opens the Verwaltung, so per-category rights can be set only after that.

| Who | Rights in the extension | ChurchTools rights |
| --- | --- | --- |
| Listeners (members) | „view“; „Kategorien sehen“ (`view custom category`) and „Daten in Kategorie sehen“ (`view custom data`), **only on the category „Katalog“** | none |
| Jukebox admins / editors | additionally `create custom category`, and on all three categories (Katalog, Aufnahmen, Einstellungen) `view custom category`, `view custom data`, `create custom data`, `edit custom data`, `delete custom data` | see the services calendar, its Abläufe, the song database and the Dienste for music and sermon |

Listeners never read the Ablaufpläne or the person records: they only read the published
catalog, and it holds first names only. Give the editor rights to at least two people, so the
timings don't depend on one person.

To check: open the jukebox in a private window with a plain member account after the first
publish (step 4). It must show the songs, and no Verwaltung link.

## 4. First setup

In the Verwaltung:

1. **Einstellungen:** the calendar(s) whose events are services (comma-separated names), the
   first service date to include, the Dienst whose people are the band („Dienst Musik“) and the
   one for sermons („Dienst Predigt“), what listeners find („Hörer finden“:
   songs, sermons or both; with both, „Startet mit“ sets which opens first), and the church's time zone („Zeitzone der
   Gemeinde“, a name like `Europe/Berlin` or `America/Chicago`; it decides the date a service
   is listed under and is pre-filled with your browser's zone). „Einstellungen speichern“.
2. **YouTube-Kanal** (optional, recommended): the channel (`@handle`, channel id or link) and a
   YouTube Data API key. With it, the Verwaltung suggests each service's recording, and the
   editor can read video titles and the live stream's start. Creating the key:
   1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials), a project with
      "YouTube Data API v3" enabled → create an API key.
   2. "Application restrictions" → "Websites": `https://<your-instance>/*` (add a test instance
      too if you use one). "API restrictions" → only "YouTube Data API v3".
   3. Paste it into the Verwaltung and save. It is stored in the category „Einstellungen“,
      which only admins can read, and is never written into a backup.
3. **Recordings:** take the suggestions („Übernehmen“, or „Alle sicheren Vorschläge
   übernehmen“), or paste a YouTube link per service.
4. **Time the songs** of at least one service in the editor („Bearbeiten“), see the
   [editor guide](docs/anleitung-bearbeiter.md).
5. **„Katalog veröffentlichen“.** Listeners see what is published, nothing else. Saving a
   service in the editor publishes that service on its own.

**YouTube quota.** The YouTube Data API is free: 10,000 units per project and day, no billing
account. A recording lookup costs about 3–5 units (it never uses the 100-unit search), and runs
only when the Verwaltung opens and a service lacks a recording, or on „Aufnahmen suchen“. If
the quota runs out the page says so; pasting links by hand always works. The key travels to
Google with each lookup, so an admin can see it in the developer tools; the website
restriction stops other sites from using it, and the worst misuse is a used-up day's quota. If
that happens, create a new key.

## 5. Phones and the ChurchTools app

The jukebox is built for phones as well as desktops (checked on iPhone and Android screen
sizes, light and dark, with the axe accessibility checker). Playback uses YouTube's embedded
player, so it follows YouTube's rules: phones may need a tap on the video for the first play,
and playback can stop when the screen locks. Whether extensions open inside the ChurchTools app depends on ChurchTools; the
page itself works in any phone browser at `https://<your-instance>/ccm/jukebox/`.

## Updates

Download a backup first. Then upload the new zip for the existing extension, with the same
key; the data store belongs to the extension and stays. If ChurchTools only lets you remove and
add the extension again, follow "Reinstalling" below. Each
[release](https://github.com/jmnietsch/ct-jukebox/releases) lists its changes; after an update
open the Verwaltung once and, if the release notes say so, „Katalog veröffentlichen“.

## Backups

Verwaltung → **Sicherung**:

- **„Sicherung herunterladen“** saves one JSON file with everything only the jukebox knows:
  per service the recording, timings, kinds, tags and segments, plus the settings (without the
  API key). The catalog is not in it; „Katalog veröffentlichen“ rebuilds it.
- **Import:** choose the file; the page shows what would change. „Nur fehlende Gottesdienste
  ergänzen“ never touches existing services; „Gottesdienste aus der Datei überschreiben“ lets
  the file win for the services it contains (others stay). Then „Import ausführen“ and
  „Katalog veröffentlichen“.

Download a backup after each round of timing work, and before every ChurchTools or extension
update.

Services and agenda items are identified by their ChurchTools ids, which are per instance. A
backup therefore only fits the instance it came from: it restores a reinstall, but cannot
move timings from a test instance to production.

**Reinstalling** (new key, emptied store, or ChurchTools migrated extensions):

1. Install the zip, open the Verwaltung once (this creates the categories).
2. Set the category rights again (section 3).
3. Import the backup, enter the YouTube API key again, „Katalog veröffentlichen“.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Empty page, console: "MIME type text/html" for `assets/…js` | The key in ChurchTools isn't the zip's key (section 1). |
| Members see only „Hier erscheinen die Lieder, sobald …“ | Category rights missing on „Katalog“ (section 3), or nothing published yet. |
| Verwaltung link missing for an editor | They lack „Abläufe sehen“ in ChurchTools. |
| „Kalender nicht gefunden“ | Calendar name in Einstellungen differs from ChurchTools (spelling, spaces). |
| Video doesn't play | Check the video is public or unlisted and allows embedding. `?view=diagnose` plays the newest published segment, checks the storage and copies a report. |
| „Quota“ error on lookups | Daily YouTube quota used up; wait until the next day or paste links by hand. |

The diagnostics page `?view=diagnose` checks session, storage and the YouTube embed inside
ChurchTools; „Bericht kopieren“ copies its results for a bug report.

## Languages

The page speaks English or German, following the language ChurchTools is shown in, else the
browser's. Other languages get English; when nothing is known, German. A build can force one
with `VITE_LANGUAGE=en`.
