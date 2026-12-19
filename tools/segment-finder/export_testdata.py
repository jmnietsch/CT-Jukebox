#!/usr/bin/env python3
"""Packs the cached detection results (no audio) into tests/data, so the song finder can be
tuned and regression-tested without downloading the recordings again.

Per video: tests/data/<id>.json.gz with the speech/music timeline and the level in dB per 0.5 s.
"""

from __future__ import annotations

import gzip
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
HOP = 0.5


def main() -> int:
    cache = HERE / ".cache"
    target = HERE / "tests" / "data"
    target.mkdir(parents=True, exist_ok=True)
    count = 0
    for ina in sorted(cache.glob("*.ina.json")):
        vid = ina.name[: -len(".ina.json")]
        env_file = cache / f"{vid}.envelope.npy"
        if not env_file.exists():
            print(f"{vid}: keine Lautstärke-Hüllkurve, übersprungen")
            continue
        power = np.load(env_file)
        per = int(round(HOP / 0.1))
        usable = len(power) // per * per
        level = 10 * np.log10(np.maximum(power[:usable].reshape(-1, per).mean(axis=1), 1e-12))
        data = {
            "videoId": vid,
            "hopSec": HOP,
            "timeline": json.loads(ina.read_text(encoding="utf-8")),
            "levelDb": [int(round(v)) for v in level],
        }
        out = target / f"{vid}.json.gz"
        with gzip.open(out, "wt", encoding="utf-8") as handle:
            json.dump(data, handle, separators=(",", ":"))
        print(f"{out.name}: {out.stat().st_size // 1024} KB")
        count += 1
    print(f"{count} Videos exportiert nach {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
