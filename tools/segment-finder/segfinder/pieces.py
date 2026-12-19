"""Turns the speech/music timeline into music *pieces*: the building blocks a song is made of.

A song is one or a few consecutive pieces (a spoken intro or a prayer in the middle splits a
song into pieces). Songs a band plays without a break land in one long piece; such pieces are
cut at clear loudness dips, where one song ends and the next begins.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .detect import ENVELOPE_HOP_SEC, Segment


@dataclass
class Piece:
    start: float
    end: float
    # > 0 when the piece starts at a loudness dip inside continuous music (not after a pause):
    # how many dB the dip lies below the music around it. Deeper dips are likelier song changes.
    dip_db: float = 0.0

    @property
    def length(self) -> float:
        return self.end - self.start

    @property
    def soft_start(self) -> bool:
        return self.dip_db > 0


def music_runs(timeline: list[Segment], glue_sec: float = 3.0, min_sec: float = 5.0) -> list[tuple[float, float]]:
    """Music intervals, with short interruptions (< glue_sec) glued over."""
    runs: list[list[float]] = []
    for label, start, end in timeline:
        if label != "music":
            continue
        if runs and start - runs[-1][1] < glue_sec:
            runs[-1][1] = end
        else:
            runs.append([start, end])
    return [(a, b) for a, b in runs if b - a >= min_sec]


def db(power: np.ndarray) -> np.ndarray:
    return 10 * np.log10(np.maximum(power, 1e-12))


def smooth(values: np.ndarray, frames: int) -> np.ndarray:
    if frames <= 1 or len(values) < frames:
        return values
    kernel = np.ones(frames) / frames
    return np.convolve(values, kernel, mode="same")


def dip_splits(
    power: np.ndarray,
    start: float,
    end: float,
    depth_db: float = 8.0,
    min_gap_sec: float = 20.0,
) -> list[tuple[float, float]]:
    """Candidate song changes inside continuous music: (time, depth in dB) of loudness dips.

    A dip is a local minimum of the level (1 s average) at least depth_db below the run's
    median. Candidates are kept at least min_gap_sec apart (deepest first) and away from the
    run's ends. Which of them really are song changes is left to the alignment.
    """
    hop = ENVELOPE_HOP_SEC
    a, b = int(start / hop), int(end / hop)
    margin = int(min_gap_sec / hop)
    if b - a < 2 * margin:
        return []
    level = smooth(db(power[a:b]), int(1.0 / hop))
    median = float(np.median(level))
    chosen: list[int] = []
    for index in np.argsort(level):
        if level[index] > median - depth_db:
            break
        if index < margin or index > len(level) - margin:
            continue
        if any(abs(index - c) < margin for c in chosen):
            continue
        chosen.append(int(index))
    return sorted((start + c * hop, median - float(level[c])) for c in chosen)


def build_pieces(timeline: list[Segment], power: np.ndarray | None, **options) -> list[Piece]:
    pieces: list[Piece] = []
    glue = options.get("glue_sec", 3.0)
    for start, end in music_runs(timeline, glue_sec=glue):
        cuts = []
        if power is not None and len(power):
            cuts = dip_splits(power, start, end, depth_db=options.get("dip_db", 10.0))
        bounds = [(start, 0.0), *cuts, (end, 0.0)]
        for i in range(len(bounds) - 1):
            pieces.append(Piece(bounds[i][0], bounds[i + 1][0], bounds[i][1] if i > 0 else 0.0))
    return pieces


def speech_runs(timeline: list[Segment], glue_sec: float = 15.0) -> list[tuple[float, float]]:
    """Speech with short breaks (music stings, silence) glued over, e.g. the sermon."""
    runs: list[list[float]] = []
    for label, start, end in timeline:
        if label != "speech":
            continue
        if runs and start - runs[-1][1] < glue_sec:
            runs[-1][1] = end
        else:
            runs.append([start, end])
    return [(a, b) for a, b in runs]


def loudness_db(power: np.ndarray, start: float, end: float) -> float | None:
    """Gated mean level of a segment in dBFS: frames more than 20 dB below the loud part don't count."""
    a, b = int(start / ENVELOPE_HOP_SEC), int(end / ENVELOPE_HOP_SEC)
    part = power[a:b]
    if len(part) == 0:
        return None
    levels = db(part)
    gate = max(-60.0, float(np.percentile(levels, 95)) - 20.0)
    kept = part[levels > gate]
    return float(db(np.array([kept.mean()]))[0]) if len(kept) else None
