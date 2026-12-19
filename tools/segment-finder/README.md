# Segment-Finder (lokales Zusatz-Skript)

Findet in der YouTube-Aufnahme eines Gottesdienstes die **Lieder** (und die Predigt) und ordnet
sie den Liedern im **Ablaufplan** zu. Ergebnis sind *Vorschläge* mit Start, Ende und Lautstärke
(`gainDb`), die im Editor der Erweiterung geprüft werden. Läuft lokal auf dem PC, nicht in
ChurchTools.

So arbeitet es:

1. **Audio laden** mit `yt-dlp` (nur die Tonspur, einmal pro Video, liegt dann in `.cache/`).
2. **Sprache/Musik erkennen** mit [inaSpeechSegmenter](https://github.com/ina-foss/inaSpeechSegmenter)
   (Gesang mit Band = Musik, Reden über Klavier meist = Sprache). Auch gecacht.
3. **Musikstücke bilden**: kurze Unterbrechungen (< 3 s) werden überbrückt; Lieder, die die Band
   ohne Pause spielt, werden an deutlichen Lautstärke-Einbrüchen getrennt.
4. **Dem Ablauf zuordnen**: Die Lieder des Ablaufs werden der Reihe nach auf die Musikstücke
   gelegt. Weil der Stream nie genau zur geplanten Zeit beginnt und Gottesdienste sich
   verschieben, zählen vor allem die **Abstände** zwischen den Liedern laut Plan. Vorspiel,
   Kollekten-Musik usw. dürfen übrig bleiben, Lieder dürfen fehlen.
5. **Lautstärke**: pro Lied ein `gainDb` (nur leiser, nie lauter, wie im Player).

## Einrichten (Windows, einmalig)

Voraussetzungen: **Python 3.10–3.13** (TensorFlow gibt es für 3.14 noch nicht) und **ffmpeg**
im PATH (`winget install Gyan.FFmpeg`).

```powershell
cd tools\segment-finder
py -3.12 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
pip install --no-deps "inaSpeechSegmenter>=0.8,<0.9"
```

(`--no-deps`, weil inaSpeechSegmenter sonst `tensorflow[and-cuda]` verlangt, das es für
Windows nicht gibt. Läuft auf der CPU: etwa 1 Minute pro Gottesdienst.)

Für den Ablauf aus ChurchTools eine Datei `tools\segment-finder\.env` anlegen (nicht im Git):

```
CT_URL=https://example.church.tools
CT_TOKEN=<Login-Token eines Benutzers, der Ablaufpläne sehen darf>
```

## Benutzen

```powershell
# Ein Gottesdienst: Video + Event-ID aus ChurchTools (Ablauf wird geladen)
python find_segments.py https://www.youtube.com/watch?v=testVideo04 --event 1234

# Ohne Ablauf: nur die Musikblöcke
python find_segments.py testVideo04

# Die 7 Prototyp-Gottesdienste mit Handzeiten: Vorschläge + Genauigkeit
python find_segments.py --prototype
python find_segments.py --prototype --only testVideo04
```

### Vorschläge in die Erweiterung hochladen

```powershell
# ein Gottesdienst
python find_segments.py testVideo04 --event 1234 --upload

# alle Gottesdienste, für die in der Verwaltung eine Aufnahme eingetragen ist und die noch
# keine Zeitmarken (oder schon Vorschläge für dieses Video) haben
python find_segments.py --all --upload
```

`--upload` schreibt die Vorschläge in die Kategorie „Vorschläge“ der Erweiterung (legt sie
beim ersten Mal an). Im Editor erscheint dann ein Hinweis, und **„Fehlende Marken
vorschlagen“** trägt sie zum Prüfen ein; erst „Speichern und veröffentlichen“ macht sie
sichtbar. Schon markierte Abschnitte bleiben unverändert. `--force` rechnet auch Gottesdienste
mit Zeitmarken oder vorhandenen Vorschlägen neu. Schlüssel der Erweiterung: `CT_EXTENSION_KEY`
in `.env` (Standard `lobpreis-jukebox`). Rechte: siehe INSTALL.md.

Die erste Erkennung dauert je nach PC einige Minuten pro Gottesdienst; danach kommt alles aus
`.cache/`, und neue Einstellungen (`--glue`, `--dip-db`, `--target-db`) sind sofort ausprobiert.

Ausgabe (in `out/`):

- `<Datum>_<Video>.segments.json`: alle Vorschläge (Ablauf-Punkt, Start, Ende, gainDb,
  Sicherheit `high`/`medium`/`low`), nicht gefundene Lieder, übrige Musik und die erkannte
  Zeitleiste (Sprache/Musik). Format `lobpreis-jukebox-segments`, Version 1.
- `<Datum>_<Video>.timings.json`: nur die Lieder, im Format der `timings.json` des Prototyps
  (Ablauf-Punkt-ID → `youtubeVideoId`, `startSec`, `endSec`, `gainDb`).

In der Konsole steht eine Tabelle: ✓ sicher, ~ wahrscheinlich, ? unsicher, ✗ nicht gefunden.

## Genauigkeit messen

`--prototype` vergleicht mit den Handzeiten aus `data/import/timings.prototype.json`
(oder `--truth <Datei>` für andere): **genau** = Start ±10 s und Ende ±15 s, **ungefähr** =
mehr als halb überlappend. Außerdem nennt es die Ziel-Lautstärke, die zu den von Hand gesetzten
Gains passt; die gehört dann als Standard für `--target-db` ins Skript.

Stand 19.12.2026 (7 Gottesdienste, 29 Lieder mit Handzeiten): **21 genau, 3 ungefähr,
5 falsch**. Die Gains liegen im Mittel 0,2 dB neben den Hand-Gains (Ziel −23,5 dB).
Die falschen sind Fälle, die der Ablauf nicht entscheiden kann: Lieder begannen einen ganzen
Musikblock später als geplant, oder zwei Lieder wurden von Hand als eines markiert.
Darum immer im Editor prüfen.

## Testdaten ohne Audio

`python export_testdata.py` packt die Erkennung aus `.cache/` (Zeitleiste + Lautstärke je
0,5 s, kein Audio) nach `tests/data/`. Damit lässt sich die Zuordnung ohne erneuten Download
verbessern und prüfen: `python find_segments.py --prototype --replay`.

## Tests

```powershell
python -m pytest tests
```

Die Tests brauchen kein Audio: Sie spielen die 7 Prototyp-Gottesdienste aus den Handzeiten
nach und prüfen die Zuordnung zum Ablauf.
