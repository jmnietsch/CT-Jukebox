"""Replays exported detection results (tests/data/<id>.json.gz) instead of audio."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

import numpy as np

from .detect import ENVELOPE_HOP_SEC, Segment

DATA = Path(__file__).resolve().parent.parent / "tests" / "data"


def available() -> list[str]:
    return sorted(p.name[: -len(".json.gz")] for p in DATA.glob("*.json.gz"))


def load(video_id: str) -> tuple[list[Segment], np.ndarray]:
    with gzip.open(DATA / f"{video_id}.json.gz", "rt", encoding="utf-8") as handle:
        data = json.load(handle)
    timeline = [(str(l), float(a), float(b)) for l, a, b in data["timeline"]]
    per = int(round(data["hopSec"] / ENVELOPE_HOP_SEC))
    power = np.repeat(10 ** (np.array(data["levelDb"], dtype=float) / 10), per)
    return timeline, power
