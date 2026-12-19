"""One recording: download, detect, cut, map to the Ablaufplan, write the suggestions."""

from __future__ import annotations

import json
import statistics
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from . import FORMAT, FORMAT_VERSION
from .agenda import Agenda
from .align import Placement, align, find_sermon, unplaced_music
from .detect import detect, envelope, fmt, media_duration
from .pieces import build_pieces, loudness_db, speech_runs
from .youtube import download_audio

DEFAULT_TARGET_DB = -23.5


@dataclass
class Options:
    cache_dir: Path
    out_dir: Path
    target_db: float = DEFAULT_TARGET_DB
    glue_sec: float = 3.0
    dip_db: float = 10.0
    quiet: bool = False
    # Use tests/data instead of downloading and detecting (for tuning without audio).
    replay: bool = False


@dataclass
class Result:
    video_id: str
    duration: float
    suggestions: list[dict]
    unplaced: list[tuple[float, float]]
    missing: list[dict]
    timeline: list[tuple[str, float, float]]
    power: object = field(repr=False, default=None)
    files: list[Path] = field(default_factory=list)


def gain_for(loudness: float | None, target_db: float) -> float:
    """Trim towards target_db; never louder than the recording (the player can only go down)."""
    if loudness is None:
        return 0.0
    gain = round((target_db - loudness) * 2) / 2
    gain = max(-20.0, min(0.0, gain))
    return 0.0 if gain == 0 else gain


def analyse(video_id: str, agenda: Agenda | None, options: Options, log=print) -> Result:
    if options.replay:
        from .testdata import load

        timeline, power = load(video_id)
        duration = timeline[-1][2]
    else:
        log(f"▶ {video_id}: Audio laden …")
        audio, meta = download_audio(video_id, options.cache_dir, quiet=options.quiet)
        meta_file = options.cache_dir / f"{video_id}.meta.json"
        if meta:
            meta_file.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        log("  Sprache/Musik erkennen (dauert beim ersten Mal einige Minuten) …")
        timeline = detect(audio, options.cache_dir / f"{video_id}.ina.json", progress=log)
        power = envelope(audio, options.cache_dir / f"{video_id}.envelope.npy")
        duration = timeline[-1][2] if timeline else media_duration(audio)

    pieces = build_pieces(timeline, power, glue_sec=options.glue_sec, dip_db=options.dip_db)
    songs = agenda.songs if agenda else []
    placements, _ = align(songs, pieces) if songs else ([], 0.0)

    suggestions = [_song(p, power, options.target_db) for p in placements]
    placed_keys = {p.item.key for p in placements}
    missing = [{"key": s.key, "title": s.title} for s in songs if s.key not in placed_keys]

    if agenda:
        sermon_items = [item for item in agenda.items if item.kind == "sermon"]
        sermon = find_sermon(speech_runs(timeline), placements) if sermon_items else None
        if sermon:
            suggestions.append(
                {
                    "key": sermon_items[0].key,
                    "agendaItemId": _int(sermon_items[0].key),
                    "title": sermon_items[0].title,
                    "kind": "sermon",
                    "startSec": round(sermon[0], 1),
                    "endSec": round(sermon[1], 1),
                    "gainDb": 0,
                    "confidence": "medium",
                }
            )
    unplaced = unplaced_music(pieces, placements)
    if not songs:
        # Without an Ablauf every longer music piece is a candidate.
        for n, (start, end) in enumerate(unplaced, 1):
            loud = loudness_db(power, start, end)
            suggestions.append(
                {"key": f"music{n}", "title": f"Musik {n}", "kind": "music", "startSec": round(start, 1),
                 "endSec": round(end, 1), "gainDb": gain_for(loud, options.target_db), "confidence": "low",
                 "loudnessDb": None if loud is None else round(loud, 1)}
            )
        unplaced = []
    suggestions.sort(key=lambda s: s["startSec"])
    return Result(video_id, duration, suggestions, unplaced, missing, timeline, power)


def _int(key: str) -> int | None:
    return int(key) if key.isdigit() else None


def _song(p: Placement, power, target_db: float) -> dict:
    loud = loudness_db(power, p.start, p.end)
    return {
        "key": p.item.key,
        "agendaItemId": _int(p.item.key),
        "title": p.item.title,
        "kind": "song",
        "startSec": round(p.start, 1),
        "endSec": round(p.end, 1),
        "gainDb": gain_for(loud, target_db),
        "confidence": p.confidence,
        "loudnessDb": None if loud is None else round(loud, 1),
        "deviationSec": round(p.deviation),
    }


def write(result: Result, agenda: Agenda | None, options: Options) -> list[Path]:
    options.out_dir.mkdir(parents=True, exist_ok=True)
    date = (agenda.start or "")[:10] if agenda else ""
    stem = f"{date}_{result.video_id}" if date else result.video_id
    document = {
        "format": FORMAT,
        "version": FORMAT_VERSION,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "youtubeVideoId": result.video_id,
        "durationSec": round(result.duration, 1),
        "event": None
        if agenda is None
        else {"source": agenda.source, "eventId": agenda.event_id, "startDate": agenda.start, "name": agenda.name},
        "params": {"targetDb": options.target_db, "glueSec": options.glue_sec, "dipDb": options.dip_db},
        "note": "Vorschläge: vor dem Speichern im Editor prüfen.",
        "suggestions": result.suggestions,
        "missing": result.missing,
        "unplacedMusic": [{"startSec": round(a, 1), "endSec": round(b, 1)} for a, b in result.unplaced],
        "timeline": [[label, round(a, 1), round(b, 1)] for label, a, b in result.timeline if b - a >= 1.0],
    }
    segments_file = options.out_dir / f"{stem}.segments.json"
    segments_file.write_text(json.dumps(document, ensure_ascii=False, indent=1), encoding="utf-8")
    files = [segments_file]

    # Same shape as the prototype's timings.json (agenda item id → timing).
    timings = {
        s["key"]: {"youtubeVideoId": result.video_id, "startSec": s["startSec"], "endSec": s["endSec"], "gainDb": s["gainDb"]}
        for s in result.suggestions
        if s["kind"] == "song" and s.get("agendaItemId")
    }
    if timings:
        timings_file = options.out_dir / f"{stem}.timings.json"
        timings_file.write_text(json.dumps(timings, ensure_ascii=False, indent=2), encoding="utf-8")
        files.append(timings_file)
    result.files = files
    return files


def print_table(result: Result, log=print) -> None:
    marks = {"high": "✓", "medium": "~", "low": "?"}
    log(f"  {'':2} {'Start':>8} {'Ende':>8} {'Länge':>6} {'Gain':>6}  Titel")
    for s in result.suggestions:
        length = s["endSec"] - s["startSec"]
        log(
            f"  {marks.get(s['confidence'], ' '):2} {fmt(s['startSec']):>8} {fmt(s['endSec']):>8} "
            f"{int(length) // 60}:{int(length) % 60:02d} {s['gainDb']:>6}  {s['title']}"
            + ("" if s["kind"] == "song" else f"  [{s['kind']}]")
        )
    for m in result.missing:
        log(f"  ✗ {'–':>8} {'–':>8} {'':>6} {'':>6}  {m['title']}  (nicht gefunden)")
    if result.unplaced:
        log("  Weitere Musik ohne Platz im Ablauf: " + ", ".join(f"{fmt(a)}–{fmt(b)}" for a, b in result.unplaced))


def implied_target(result: Result, truth: dict) -> list[float]:
    """Per hand-timed song: the target level its hand-set gain implies (loudness + gain)."""
    values = []
    for value in truth.values():
        if not isinstance(value, dict) or value.get("youtubeVideoId") != result.video_id:
            continue
        gain = value.get("gainDb")
        if not isinstance(gain, (int, float)) or gain >= 0:
            continue
        loud = loudness_db(result.power, value["startSec"], value["endSec"])
        if loud is not None:
            values.append(loud + gain)
    return values


def median(values: list[float]) -> float | None:
    return statistics.median(values) if values else None
