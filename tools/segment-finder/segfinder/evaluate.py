"""Compares suggestions with hand-made timings (the prototype's timings.json format)."""

from __future__ import annotations

from dataclasses import dataclass

START_OK = 10.0
END_OK = 15.0


@dataclass
class Check:
    key: str
    title: str
    truth: tuple[float, float]
    found: tuple[float, float] | None

    @property
    def start_error(self) -> float | None:
        return None if self.found is None else self.found[0] - self.truth[0]

    @property
    def end_error(self) -> float | None:
        return None if self.found is None else self.found[1] - self.truth[1]

    @property
    def overlap(self) -> float:
        """Intersection over union, 0–1."""
        if self.found is None:
            return 0.0
        inter = max(0.0, min(self.found[1], self.truth[1]) - max(self.found[0], self.truth[0]))
        union = max(self.found[1], self.truth[1]) - min(self.found[0], self.truth[0])
        return inter / union if union > 0 else 0.0

    @property
    def verdict(self) -> str:
        if self.found is None:
            return "fehlt"
        if abs(self.start_error) <= START_OK and abs(self.end_error) <= END_OK:  # type: ignore[arg-type]
            return "genau"
        if self.overlap >= 0.5:
            return "ungefähr"
        return "falsch"


def compare(truth: dict, video_id: str, suggestions: list[dict], titles: dict[str, str]) -> list[Check]:
    found = {s["key"]: (s["startSec"], s["endSec"]) for s in suggestions if s.get("kind") == "song"}
    checks = []
    for key, value in truth.items():
        if not isinstance(value, dict) or value.get("youtubeVideoId") != video_id:
            continue
        checks.append(Check(key, titles.get(key, key), (value["startSec"], value["endSec"]), found.get(key)))
    return sorted(checks, key=lambda c: c.truth[0])


def summary(checks: list[Check]) -> dict[str, int]:
    counts = {"genau": 0, "ungefähr": 0, "falsch": 0, "fehlt": 0}
    for check in checks:
        counts[check.verdict] += 1
    return counts
