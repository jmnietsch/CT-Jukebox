# Jukebox: Anleitung für Bearbeiter

Für alle, die in der Jukebox Gottesdienste pflegen: Aufnahme eintragen, Lieder (oder Predigten)
markieren, veröffentlichen. Installation und Rechte stehen in [INSTALL.md](../INSTALL.md).

## Was die Jukebox macht

Die Jukebox spielt einzelne Lieder aus den YouTube-Aufnahmen unserer Gottesdienste ab. Dafür
braucht sie pro Gottesdienst zwei Dinge:

1. **die Aufnahme** (YouTube-Link), und
2. **Zeitmarken**: wo jedes Lied in der Aufnahme beginnt und endet.

Titel und Band kommen aus ChurchTools (Ablaufplan, Liederdatenbank, Dienst
„Musik“). Hörer sehen nur, was veröffentlicht ist, und von den Mitwirkenden nur Vornamen.

## Der wöchentliche Ablauf

Nach jedem Gottesdienst, sobald die Aufnahme auf YouTube ist (ca. 10 Minuten):

1. Jukebox öffnen → **Verwaltung** (Knopf im Kopf der Seite).
2. Unter **Gottesdienste** den neuen Gottesdienst suchen. Meist steht schon ein
   **Vorschlag** für die Aufnahme da: Titel prüfen, **„Übernehmen“**. Sonst den YouTube-Link
   in das Feld kopieren.
3. **„Bearbeiten“** öffnet den Editor für diesen Gottesdienst.
4. Lieder markieren (siehe unten), dann **„Speichern und veröffentlichen“**. Fertig: Hörer
   sehen die Lieder nach dem Neuladen der Seite.

Fehlt der Gottesdienst in der Liste, hat er noch keinen Ablaufplan oder liegt vor dem Datum in
den Einstellungen.

Gibt es von einem Gottesdienst keine Aufnahme, oder soll er nicht in der Jukebox stehen: das
**Auge** neben „Bearbeiten“ blendet ihn aus. Er zählt dann nicht mehr mit, bekommt keine
Vorschläge und verschwindet nach **„Katalog veröffentlichen“** für Hörer. Unter dem Filter
**„Ausgeblendet“** steht er weiter; dort holt ihn das Auge zurück. Aufnahme und Zeitmarken
bleiben erhalten, und die Sicherung enthält die Markierung.

Sind in den Einstellungen unter **„Hörer finden“** Lieder und Predigten angehakt, zeigt der Status
beides einzeln („2 von 4 Liedern markiert“, „Predigt nicht markiert“). **„Fertig“** heißt: alles
markiert. Hörer wechseln oben auf der Seite zwischen Liedern und Predigten; der Umschalter
erscheint, sobald von beidem etwas veröffentlicht ist.

## Lieder markieren im Editor

Links steht der Ablaufplan, in der Mitte das Video, rechts die Angaben zum gewählten Abschnitt.

1. Ein Lied im Ablaufplan anklicken.
2. Video abspielen und genau am Liedanfang **S** drücken (oder „Setzen (S)“ unter Start),
   am Liedende **E** (oder „Setzen (E)“ unter Ende).
3. Prüfen: **„Ab Start anhören“** und **„Vor dem Ende anhören“** spielen die Ränder an.
   Feinkorrektur mit den Knöpfen ±0,5 / 1 / 5 s.
4. Mit **↓** zum nächsten Lied, weiter bei Schritt 2.

**Tastatur:** Leertaste Play/Pause, ← / → 5 s zurück/vor (mit Umschalt 1 s), ↑ / ↓ voriger /
nächster Abschnitt, S Start, E Ende.

**Schneller mit Vorschlägen:** Das erste Lied genau markieren, dann **„Zeitmarken
vorschlagen“** (unter „Mehr“). Die übrigen Lieder werden nach den geplanten Zeiten im
Ablaufplan grob gesetzt und als **„Vorschlag“** markiert. Jeden Vorschlag anhören und
korrigieren oder **„Vorschlag passt“** klicken. Ungeprüfte Vorschläge lassen sich nicht
speichern; **„Ungeprüfte Vorschläge verwerfen“** entfernt sie.

Wer das Segment-Finder-Skript auf dem eigenen PC nutzt (Link **„Skript herunterladen“** im
Editor): seine Ergebnisdatei über **„Vorschläge aus Datei laden“** (unter „Mehr“) einlesen. Auch
das sind Vorschläge, die geprüft werden.

## Weitere Angaben pro Abschnitt

- **Art:** Lied, Instrumental, Vortragslied, Predigt, Lesung, oder „Kein Abschnitt“, um einen
  Ablaufpunkt auszulassen. Meist erkennt die Jukebox die Art selbst.
- **Titel:** nur nötig, wenn der Ablaufpunkt keinen brauchbaren Namen hat (z. B. „Lobpreis“
  statt eines Liedtitels, oder bei Predigten). Leer = Titel aus dem Ablauf (steht grau im Feld).
- **Lied verknüpfen:** ein Lied aus der Liederdatenbank suchen und wählen; dann kommen Name
  und CCLI von dort. Geht für jeden Abschnitt, auch für Ablaufpunkte, und ersetzt
  die Verknüpfung aus dem Ablauf. „Verknüpfung lösen“ nimmt sie zurück.
- **Tags** (Komma-getrennt), z. B. „ostern, taufe“, für spätere Filter.
- **Mitwirkende:** Häkchen weg bei allen aus dem Dienst „Musik“, die bei diesem Lied nicht
  gespielt haben. Der Personenfilter der Jukebox lässt das Lied dann bei ihnen weg.
- Unter **„Weitere Optionen“**:
  - **Pegel-Ausgleich**, wenn ein Lied deutlich leiser oder lauter ist als die anderen.
  - **„In der Jukebox ausblenden“**, z. B. bei Tonproblemen. Die Zeitmarken bleiben erhalten;
    Häkchen weg holt das Lied zurück.
  - **„Teilen: weiteren Teil anlegen“**, wenn ein Ablaufpunkt mehrere Lieder enthält
    (Medley, oder ein Block „Lobpreis“ mit mehreren Liedern). Der neue Teil beginnt am Ende des
    vorigen; Ende setzen und Titel eingeben oder mit **„Lied verknüpfen“** ein Lied wählen. Auch
    der erste Teil (der Ablaufpunkt selbst) bekommt so seinen eigenen Titel oder sein Lied.

**Lied fehlt im Ablauf** (z. B. spontan gesungen): **„Abschnitt hinzufügen“** (unter „Mehr“),
Titel eingeben oder Lied verknüpfen, markieren wie oben.

Besser, wo es passt: den Ablaufplan selbst in ChurchTools korrigieren
(**„Ablaufplan in ChurchTools ↗“** oben im Editor), danach im Editor **„Ablauf neu laden“**
(unter „Mehr“). Bereits gesetzte, noch nicht gespeicherte Marken bleiben erhalten.

**„Zeitmarken ohne Ablaufpunkt“** erscheint, wenn ein markierter Ablaufpunkt später in
ChurchTools gelöscht wurde: dort einem anderen Punkt zuordnen oder entfernen.

## Speichern, gleichzeitiges Arbeiten

**„Speichern und veröffentlichen“** speichert den Gottesdienst und aktualisiert ihn sofort in
der Jukebox. Hat jemand anderes denselben Gottesdienst inzwischen gespeichert, sagt der Editor
wer und wann: neu laden, um dessen Stand zu sehen, oder **„Trotzdem speichern“**, um ihn zu
überschreiben. Darum am besten absprechen, wer welchen Gottesdienst macht.

**„Katalog veröffentlichen“** in der Verwaltung baut alles neu aus ChurchTools auf. Nötig nach
Änderungen an den Einstellungen, nach einem Import, oder wenn sich Ablaufpläne oder
Liedtitel in ChurchTools geändert haben. Die Verwaltung zeigt oben, wie viele Gottesdienste
unveröffentlichte Änderungen haben.

## Sicherung

Nach jeder größeren Runde Arbeit: Verwaltung → **Sicherung** → **„Sicherung
herunterladen“**, Datei an einem sicheren Ort ablegen. Erweiterungen sind bei ChurchTools noch
ein Prototyp; mit der Sicherung ist nach einer Neuinstallation nichts verloren.

## Häufige Fragen

**Das Video spielt im Editor nicht.** Ist es öffentlich oder „nicht gelistet“ und erlaubt es
das Einbetten? Private Videos spielen nicht.

**Der Vorschlag für die Aufnahme ist falsch.** Einfach den richtigen Link ins Feld kopieren;
er wird sofort gespeichert.

**Ein Lied ist in der Jukebox doppelt.** Wenn es in mehreren Gottesdiensten gesungen wurde,
ist das gewollt: Die Zahl am Ende der Zeile („3×“) zeigt alle Versionen.

**Eine Hörerin sieht ein Lied nicht.** Hat es Zeitmarken, ist es nicht ausgeblendet, und wurde
nach dem Speichern die Seite neu geladen?
