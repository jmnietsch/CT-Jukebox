#!/usr/bin/env python3
"""Findet Lieder (und die Predigt) in der YouTube-Aufnahme eines Gottesdienstes.

Beispiele:
  python find_segments.py https://www.youtube.com/watch?v=testVideo04 --event 1234
  python find_segments.py testVideo04                       # ohne Ablauf: nur Musikblöcke
  python find_segments.py --prototype                       # die 7 Prototyp-Gottesdienste + Genauigkeit
  python find_segments.py testVideo04 --event 1234 --upload # Vorschläge in die Erweiterung schreiben
  python find_segments.py --all --upload                    # alle Gottesdienste mit Aufnahme, noch ohne Zeitmarken

Siehe README.md.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import warnings
from pathlib import Path

# TensorFlow (inside inaSpeechSegmenter) is chatty; its notes don't matter here.
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
warnings.filterwarnings("ignore")

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(HERE))

from segfinder.agenda import churchtools_from_env, load_dotenv, prototype_services  # noqa: E402
from segfinder.detect import fmt  # noqa: E402
from segfinder.evaluate import compare, summary  # noqa: E402
from segfinder.run import DEFAULT_TARGET_DB, Options, analyse, implied_target, median, print_table, write  # noqa: E402
from segfinder.youtube import video_id  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("video", nargs="?", help="YouTube-Link oder Video-ID")
    parser.add_argument("--event", type=int, help="ChurchTools-Event-ID des Gottesdienstes (Ablauf aus CT_URL/CT_TOKEN)")
    parser.add_argument("--upload", action="store_true", help="Vorschläge in die Erweiterung schreiben (Editor zeigt sie zum Prüfen)")
    parser.add_argument("--all", action="store_true", help="alle Gottesdienste, für die in der Erweiterung eine Aufnahme eingetragen ist")
    parser.add_argument("--force", action="store_true", help="mit --all: auch Gottesdienste mit Zeitmarken oder schon vorhandenen Vorschlägen")
    parser.add_argument("--prototype", action="store_true", help="die 7 Gottesdienste aus data/import/songs.prototype.json")
    parser.add_argument("--only", help="mit --prototype: nur dieses Video")
    parser.add_argument("--songs", type=Path, default=REPO / "data/import/songs.prototype.json")
    parser.add_argument("--truth", type=Path, help="Handzeiten zum Vergleich (Format timings.json); bei --prototype automatisch")
    parser.add_argument("--out", type=Path, default=HERE / "out", help="Ausgabeordner (Standard: out/)")
    parser.add_argument("--cache", type=Path, default=HERE / ".cache", help="Audio und Erkennung (Standard: .cache/)")
    parser.add_argument("--target-db", type=float, default=DEFAULT_TARGET_DB, help="Ziel-Lautstärke für gainDb")
    parser.add_argument("--glue", type=float, default=3.0, help="kürzere Musikpausen werden überbrückt (s)")
    parser.add_argument("--dip-db", type=float, default=10.0, help="Lautstärke-Einbrüche ab so viel dB gelten als mögliche Liedwechsel")
    parser.add_argument("--quiet", action="store_true")
    parser.add_argument("--replay", action="store_true", help="mit --prototype: gespeicherte Erkennung aus tests/data statt Audio")
    args = parser.parse_args(argv)

    load_dotenv(HERE / ".env")
    options = Options(args.cache, args.out, args.target_db, args.glue, args.dip_db, args.quiet, args.replay)

    jobs = []
    store = None
    if args.upload or args.all:
        from segfinder.ctstore import ExtensionStore

        store = ExtensionStore(churchtools_from_env(), os.environ.get("CT_EXTENSION_KEY", "lobpreis-jukebox"))
    truth_file = args.truth
    if args.all:
        ct = churchtools_from_env()
        existing = {s.get("eventId"): s.get("youtubeVideoId") for _, s in store.values("suggestions")}
        skipped = 0
        for recording in sorted(store.recordings(), key=lambda r: r["eventId"]):
            vid = recording.get("youtubeVideoId")
            if not vid:
                continue
            if not args.force and (recording.get("timings") or existing.get(recording["eventId"]) == vid):
                skipped += 1
                continue
            jobs.append((vid, ct.agenda(recording["eventId"])))
        print(f"{len(jobs)} Gottesdienste zu bearbeiten, {skipped} übersprungen (haben schon Zeitmarken oder Vorschläge; --force)")
    elif args.prototype:
        for agenda in prototype_services(args.songs):
            if args.only and agenda.youtube_video_id != video_id(args.only):
                continue
            jobs.append((agenda.youtube_video_id, agenda))
        if args.replay:
            from segfinder.testdata import available

            jobs = [job for job in jobs if job[0] in available()]
        truth_file = args.truth or REPO / "data/import/timings.prototype.json"
    elif args.video:
        agenda = churchtools_from_env().agenda(args.event) if args.event else None
        jobs.append((video_id(args.video), agenda))
    else:
        parser.print_help()
        return 2

    truth = json.loads(truth_file.read_text(encoding="utf-8")) if truth_file else None
    totals = {"genau": 0, "ungefähr": 0, "falsch": 0, "fehlt": 0}
    targets: list[float] = []
    failures = 0
    for vid, agenda in jobs:
        if agenda:
            print(f"\n=== {agenda.start} {agenda.name or ''} – {len(agenda.songs)} Lieder im Ablauf")
        try:
            result = analyse(vid, agenda, options)
        except Exception as error:  # one broken video shouldn't stop a batch
            print(f"  ✗ {vid}: {error}")
            failures += 1
            continue
        files = write(result, agenda, options)
        print_table(result)
        print("  → " + ", ".join(str(f) for f in files))
        if args.upload:
            if not agenda or agenda.source != "churchtools" or agenda.event_id is None:
                print("  Hochladen übersprungen: nur mit --event bzw. --all (Ablauf aus ChurchTools).")
            else:
                from segfinder.ctstore import suggestion_entry

                how = store.save_suggestion(suggestion_entry(agenda.event_id, vid, result.suggestions))
                print(f"  ↑ Vorschläge in der Erweiterung gespeichert ({how}). Im Editor: „Fehlende Marken vorschlagen“.")
        if truth:
            titles = {item.key: item.title for item in agenda.items} if agenda else {}
            checks = compare(truth, vid, result.suggestions, titles)
            for check in checks:
                errors = "" if check.found is None else f"Start {check.start_error:+.0f}s, Ende {check.end_error:+.0f}s"
                print(f"  Vergleich: {check.verdict:9} {fmt(check.truth[0])} {check.title[:40]:40} {errors}")
            for key, value in summary(checks).items():
                totals[key] += value
            targets += implied_target(result, truth)
    if failures:
        print(f"\n{failures} Video(s) fehlgeschlagen; erneut starten, Fertiges kommt aus dem Cache.")
    if truth:
        print("\nGenauigkeit (genau = Start ±10 s und Ende ±15 s):", ", ".join(f"{k} {v}" for k, v in totals.items()))
        target = median(targets)
        if target is not None:
            print(f"Ziel-Lautstärke, die zu den Hand-Gains passt: {target:.1f} dB (aktuell --target-db {options.target_db})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
