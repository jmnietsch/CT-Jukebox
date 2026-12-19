"""Maps the Ablaufplan's songs, in order, onto music pieces found in the recording.

Dynamic programming over (song, span of consecutive pieces). A placement is scored by
- how well the gap to the previously placed song matches the planned gap (the stream's start
  and the service's drift are unknown, so only *relative* times are trusted),
- whether the span looks like one song (length, pauses inside, planned duration),
- what it leaves out: songs not found and long music pieces skipped.
Lower cost is better; songs may stay unplaced (not played, or cut from the stream).
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .agenda import AgendaItem
from .pieces import Piece

MAX_PARTS = 4
MAX_INNER_GAP = 45.0
MIN_SONG = 45.0
MAX_SONG = 900.0
MISS = 3.0
SKIP_LONG_PIECE = 0.25
LONG_PIECE = 90.0
STREAM_LEAD = 300.0  # the stream usually starts a few minutes before the service


@dataclass
class Span:
    first: int
    last: int
    start: float
    end: float
    cost: float
    soft: bool


@dataclass
class Placement:
    item: AgendaItem
    start: float
    end: float
    confidence: str  # high | medium | low
    deviation: float  # seconds off the planned gap (or planned start for the first song)


def huber(z: float) -> float:
    z = abs(z)
    return z * z if z < 2 else 4 * z - 4


def spans(pieces: list[Piece], planned_duration: float | None = None) -> list[Span]:
    result = []
    for first in range(len(pieces)):
        for last in range(first, min(len(pieces), first + MAX_PARTS)):
            gaps = [pieces[k + 1].start - pieces[k].end for k in range(first, last)]
            if any(g > MAX_INNER_GAP for g in gaps):
                break
            start, end = pieces[first].start, pieces[last].end
            length = end - start
            if length > MAX_SONG:
                break
            if length < MIN_SONG:
                continue
            cost = 0.01 * sum(gaps) + 0.15 * (last - first)
            if length < 90:
                cost += (90 - length) / 30
            if length > 480:
                cost += (length - 480) / 240
            result.append(Span(first, last, start, end, cost, pieces[first].soft_start))
    return result


def _duration_cost(span: Span, item: AgendaItem) -> float:
    planned = item.planned_duration if item.planned_duration and item.planned_duration > 0 else 240.0
    return 0.3 * abs(math.log((span.end - span.start) / planned))


def _skipped(pieces: list[Piece], after: int, before: int) -> int:
    return sum(1 for k in range(after + 1, before) if pieces[k].length >= LONG_PIECE)


def align(songs: list[AgendaItem], pieces: list[Piece]) -> tuple[list[Placement], float]:
    n = len(songs)
    if n == 0 or not pieces:
        return [], MISS * n
    cands = spans(pieces)
    m = len(cands)
    inf = float("inf")
    # best[i][c]: cost of the best plan whose last placed song is i, placed on cands[c]
    best = [[inf] * m for _ in range(n)]
    back: list[list[tuple[int, int] | None]] = [[None] * m for _ in range(n)]

    def gap_z(prev: AgendaItem, prev_start: float, item: AgendaItem, start: float, steps: int) -> tuple[float, float]:
        if prev.planned_offset is not None and item.planned_offset is not None:
            planned = item.planned_offset - prev.planned_offset
            tol = 90 + 0.25 * abs(planned)
        else:
            planned, tol = 300.0 * steps, 600.0 * steps
        deviation = (start - prev_start) - planned
        return deviation / tol, deviation

    for i, item in enumerate(songs):
        for c, span in enumerate(cands):
            local = span.cost + _duration_cost(span, item)
            # i is the first placed song
            if item.planned_offset is not None:
                deviation = span.start - (item.planned_offset + STREAM_LEAD)
                start_cost = 0.5 * huber(deviation / (600 + 0.25 * item.planned_offset))
            else:
                start_cost = 0.0
            cost = local + start_cost + MISS * i + 0.1 * _skipped(pieces, -1, span.first)
            best_back = None
            for k in range(i):
                miss = MISS * (i - k - 1)
                for pc, prev_span in enumerate(cands):
                    if best[k][pc] == inf or prev_span.last >= span.first:
                        continue
                    z, _ = gap_z(songs[k], prev_span.start, item, span.start, i - k)
                    total = best[k][pc] + miss + local + huber(z) + SKIP_LONG_PIECE * _skipped(pieces, prev_span.last, span.first)
                    if total < cost:
                        cost, best_back = total, (k, pc)
            best[i][c] = cost
            back[i][c] = best_back

    total, end_state = MISS * n, None
    for i in range(n):
        for c in range(m):
            value = best[i][c] + MISS * (n - 1 - i)
            if value < total:
                total, end_state = value, (i, c)

    chain: list[tuple[int, int]] = []
    state = end_state
    while state is not None:
        chain.append(state)
        state = back[state[0]][state[1]]
    chain.reverse()

    placements = []
    for index, (i, c) in enumerate(chain):
        span, item = cands[c], songs[i]
        if index == 0:
            deviation = span.start - ((item.planned_offset or 0) + STREAM_LEAD)
            z = deviation / 600
        else:
            k, pc = chain[index - 1]
            z, deviation = gap_z(songs[k], cands[pc].start, item, span.start, i - k)
        local = span.cost + _duration_cost(span, item)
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
    result = []
    for piece in pieces:
        if piece.length < min_sec:
            continue
        if any(p.start - 1 <= piece.start and piece.end <= p.end + 1 for p in placements):
            continue
        result.append((piece.start, piece.end))
    return result


def find_sermon(speech: list[tuple[float, float]], placements: list[Placement], min_sec: float = 600.0) -> tuple[float, float] | None:
    """The longest speech run of at least 10 minutes that overlaps no song."""
    best = None
    for start, end in speech:
        if end - start < min_sec:
            continue
        if any(p.start < end and start < p.end for p in placements):
            continue
        if best is None or end - start > best[1] - best[0]:
            best = (start, end)
    return best
