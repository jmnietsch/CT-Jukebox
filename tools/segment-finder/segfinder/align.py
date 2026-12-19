"""Maps the Ablaufplan's songs, in order, onto music pieces found in the recording.

Dynamic programming over (song, span of consecutive pieces). A placement is scored by
- how well the gap to the previously placed song matches the planned gap (the stream's start
  and the service's drift are unknown, so mostly *relative* times are trusted),
- whether the span looks like one song: length, pauses inside, planned duration, and for
  songs played back to back how clear the loudness dips at its edges are,
- what it leaves out: songs not found and long music pieces skipped.
Lower cost is better; songs may stay unplaced (not played, or cut from the stream).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from .agenda import AgendaItem
from .pieces import Piece


@dataclass
class Params:
    max_hard_parts: int = 4  # pieces separated by real pauses (spoken intro, prayer)
    max_inner_gap: float = 45.0
    min_song: float = 45.0
    max_song: float = 900.0
    miss: float = 3.0  # a planned song that isn't placed
    skip_per_min: float = 0.1  # music left out between two placed songs, per minute
    skip_before_first_per_min: float = 0.02  # music before the first song (prelude, countdown)
    stream_lead: float = 300.0  # the stream usually starts a few minutes before the service
    gap_tol_base: float = 90.0
    gap_tol_rel: float = 0.4
    hard_part: float = 0.15  # per extra part after a pause
    soft_cross: float = 0.05  # per loudness dip inside the span
    soft_edge: float = 0.4  # starting/ending at a shallow dip instead of a pause
    soft_edge_full_db: float = 20.0  # dips this deep cost only soft_edge_min
    soft_edge_min: float = 0.0
    duration_weight: float = 0.6
    first_weight: float = 0.5


@dataclass
class Span:
    first: int
    last: int
    start: float
    end: float
    cost: float


@dataclass
class Placement:
    item: AgendaItem
    start: float
    end: float
    confidence: str  # high | medium | low
    deviation: float  # seconds off the planned gap (or planned start for the first song)


def huber(z):
    z = np.abs(z)
    return np.where(z < 2, z * z, 4 * z - 4)


def _edge_cost(dip_db: float, p: Params, min_db: float = 8.0) -> float:
    if dip_db <= 0:
        return 0.0
    share = min(1.0, max(0.0, (dip_db - min_db) / max(1e-6, p.soft_edge_full_db - min_db)))
    return p.soft_edge_min + (p.soft_edge - p.soft_edge_min) * (1.0 - share)


def spans(pieces: list[Piece], p: Params) -> list[Span]:
    result = []
    for first in range(len(pieces)):
        hard_parts, gaps, softs = 1, 0.0, 0
        for last in range(first, len(pieces)):
            if last > first:
                if pieces[last].soft_start:
                    softs += 1
                else:
                    gap = pieces[last].start - pieces[last - 1].end
                    if gap > p.max_inner_gap:
                        break
                    hard_parts += 1
                    gaps += gap
            if hard_parts > p.max_hard_parts:
                break
            start, end = pieces[first].start, pieces[last].end
            length = end - start
            if length > p.max_song:
                break
            if length < p.min_song:
                continue
            cost = 0.01 * gaps + p.hard_part * (hard_parts - 1) + p.soft_cross * softs
            cost += _edge_cost(pieces[first].dip_db, p)
            if last + 1 < len(pieces):
                cost += _edge_cost(pieces[last + 1].dip_db, p)
            if length < 90:
                cost += (90 - length) / 30
            if length > 480:
                cost += (length - 480) / 240
            result.append(Span(first, last, start, end, cost))
    return result


def _duration_cost(length: float, item: AgendaItem, p: Params) -> float:
    planned = item.planned_duration if item.planned_duration and item.planned_duration > 0 else 240.0
    return p.duration_weight * abs(math.log(length / planned))


def align(songs: list[AgendaItem], pieces: list[Piece], p: Params | None = None) -> tuple[list[Placement], float]:
    p = p or Params()
    n = len(songs)
    if n == 0 or not pieces:
        return [], p.miss * n
    cands = spans(pieces, p)
    m = len(cands)
    if m == 0:
        return [], p.miss * n
    starts = np.array([c.start for c in cands])
    firsts = np.array([c.first for c in cands])
    lasts = np.array([c.last for c in cands])
    span_cost = np.array([c.cost for c in cands])
    lengths = np.array([c.end - c.start for c in cands])
    # music_before[k] = minutes of music in pieces before piece k; skipped music by subtraction
    music_before = np.concatenate([[0.0], np.cumsum([pc.length / 60 for pc in pieces])])

    inf = np.inf
    best = np.full((n, m), inf)
    back_k = np.full((n, m), -1, dtype=int)
    back_c = np.full((n, m), -1, dtype=int)

    def gap_params(prev: AgendaItem, item: AgendaItem, steps: int) -> tuple[float, float]:
        if prev.planned_offset is not None and item.planned_offset is not None:
            planned = item.planned_offset - prev.planned_offset
            return planned, p.gap_tol_base + p.gap_tol_rel * abs(planned)
        return 300.0 * steps, 600.0 * steps

    for i, item in enumerate(songs):
        planned_dur = item.planned_duration if item.planned_duration and item.planned_duration > 0 else 240.0
        local = span_cost + p.duration_weight * np.abs(np.log(lengths / planned_dur))
        if item.planned_offset is not None:
            dev = starts - (item.planned_offset + p.stream_lead)
            start_cost = p.first_weight * huber(dev / (600 + 0.25 * item.planned_offset))
        else:
            start_cost = 0.0
        row = local + start_cost + p.miss * i + p.skip_before_first_per_min * music_before[firsts]
        bk = np.full(m, -1)
        bc = np.full(m, -1)
        for k in range(i):
            prev_best = best[k]
            valid_prev = np.isfinite(prev_best)
            if not valid_prev.any():
                continue
            planned, tol = gap_params(songs[k], item, i - k)
            idx = np.nonzero(valid_prev)[0]
            # matrix prev × current
            z = ((starts[None, :] - starts[idx, None]) - planned) / tol
            skipped = music_before[firsts][None, :] - music_before[lasts[idx] + 1][:, None]
            total = (
                prev_best[idx, None]
                + p.miss * (i - k - 1)
                + local[None, :]
                + huber(z)
                + p.skip_per_min * np.maximum(skipped, 0)
            )
            total = np.where(lasts[idx, None] < firsts[None, :], total, inf)
            arg = np.argmin(total, axis=0)
            value = total[arg, np.arange(m)]
            better = value < row
            row = np.where(better, value, row)
            bk = np.where(better, k, bk)
            bc = np.where(better, idx[arg], bc)
        best[i], back_k[i], back_c[i] = row, bk, bc

    total, end_state = p.miss * n, None
    for i in range(n):
        c = int(np.argmin(best[i]))
        value = best[i, c] + p.miss * (n - 1 - i)
        if value < total:
            total, end_state = float(value), (i, c)

    chain: list[tuple[int, int]] = []
    state = end_state
    while state is not None:
        chain.append(state)
        k, c = int(back_k[state]), int(back_c[state])
        state = (k, c) if k >= 0 else None
    chain.reverse()

    placements = []
    for index, (i, c) in enumerate(chain):
        span, item = cands[c], songs[i]
        if index == 0:
            deviation = span.start - ((item.planned_offset or 0) + p.stream_lead)
            z = deviation / 600
        else:
            k, pc = chain[index - 1]
            planned, tol = gap_params(songs[k], item, i - k)
            deviation = (span.start - cands[pc].start) - planned
            z = deviation / tol
        local = span.cost + _duration_cost(span.end - span.start, item, p)
        if abs(z) < 1 and local < 0.6:
            confidence = "high"
        elif abs(z) < 2 and local < 1.5:
            confidence = "medium"
        else:
            confidence = "low"
        placements.append(Placement(item, span.start, span.end, confidence, deviation))
    return placements, total


def unplaced_music(pieces: list[Piece], placements: list[Placement], min_sec: float = 60.0) -> list[tuple[float, float]]:
    """Music the plan doesn't explain (prelude, offering, songs missing from the Ablauf)."""
    runs: list[list[float]] = []
    for piece in pieces:
        if any(pl.start - 1 <= piece.start and piece.end <= pl.end + 1 for pl in placements):
            continue
        if runs and piece.soft_start and abs(runs[-1][1] - piece.start) < 0.5:
            runs[-1][1] = piece.end
        else:
            runs.append([piece.start, piece.end])
    return [(a, b) for a, b in runs if b - a >= min_sec]


def find_sermon(speech: list[tuple[float, float]], placements: list[Placement], min_sec: float = 600.0) -> tuple[float, float] | None:
    """The longest speech run of at least 10 minutes that overlaps no song."""
    best = None
    for start, end in speech:
        if end - start < min_sec:
            continue
        if any(pl.start < end and start < pl.end for pl in placements):
            continue
        if best is None or end - start > best[1] - best[0]:
            best = (start, end)
    return best
