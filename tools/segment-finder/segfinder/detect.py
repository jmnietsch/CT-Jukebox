"""Speech/music detection with inaSpeechSegmenter and the loudness envelope, both cached.

inaSpeechSegmenter labels every 20 ms as speech, music, noise or noEnergy. Singing with a band
counts as music; speaking over a piano pad mostly as speech. The recording is processed in
chunks so a two-hour service needs little memory.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

CHUNK_SEC = 900.0
ENVELOPE_HOP_SEC = 0.1
_SAMPLE_RATE = 16000

Segment = tuple[str, float, float]


def media_duration(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
        capture_output=True,
        text=True,
        check=True,
    )
    return float(out.stdout.strip())


def merge_labels(segments: list[Segment]) -> list[Segment]:
    """Joins touching segments with the same label (chunk borders, gender labels)."""
    merged: list[Segment] = []
    for label, start, end in sorted(segments, key=lambda s: s[1]):
        if label in {"male", "female"}:
            label = "speech"
        if merged and merged[-1][0] == label and start - merged[-1][2] < 0.05:
            merged[-1] = (label, merged[-1][1], max(end, merged[-1][2]))
        else:
            merged.append((label, start, end))
    return merged


def detect(audio: Path, cache: Path, progress=print) -> list[Segment]:
    if cache.exists():
        return [tuple(s) for s in json.loads(cache.read_text(encoding="utf-8"))]  # type: ignore[misc]

    from inaSpeechSegmenter import Segmenter

    segmenter = Segmenter(vad_engine="smn", detect_gender=False)
    duration = media_duration(audio)
    segments: list[Segment] = []
    start = 0.0
    while start < duration:
        stop = min(duration, start + CHUNK_SEC)
        progress(f"  Erkennung {fmt(start)}–{fmt(stop)} von {fmt(duration)}")
        segments.extend((str(l), float(a), float(b)) for l, a, b in segmenter(str(audio), start_sec=start, stop_sec=stop))
        start = stop
    segments = merge_labels(segments)
    cache.write_text(json.dumps([[l, round(a, 2), round(b, 2)] for l, a, b in segments]), encoding="utf-8")
    return segments


def envelope(audio: Path, cache: Path) -> np.ndarray:
    """Power per 100 ms frame (mean square of the 16 kHz mono signal), streamed from ffmpeg."""
    if cache.exists():
        return np.load(cache)
    hop = int(_SAMPLE_RATE * ENVELOPE_HOP_SEC)
    proc = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", str(audio), "-ac", "1", "-ar", str(_SAMPLE_RATE), "-f", "f32le", "-"],
        stdout=subprocess.PIPE,
    )
    assert proc.stdout is not None
    frames: list[np.ndarray] = []
    rest = np.zeros(0, dtype=np.float32)
    while True:
        raw = proc.stdout.read(hop * 4 * 600)  # one minute
        if not raw:
            break
        data = np.concatenate([rest, np.frombuffer(raw, dtype=np.float32)])
        usable = len(data) // hop * hop
        if usable:
            frames.append((data[:usable].reshape(-1, hop).astype(np.float64) ** 2).mean(axis=1))
        rest = data[usable:]
    proc.wait()
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg konnte {audio} nicht lesen")
    power = np.concatenate(frames) if frames else np.zeros(0)
    np.save(cache, power)
    return power


def fmt(seconds: float) -> str:
    seconds = int(round(seconds))
    return f"{seconds // 3600}:{seconds // 60 % 60:02d}:{seconds % 60:02d}"
