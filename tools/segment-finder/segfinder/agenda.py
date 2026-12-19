"""The service's Ablaufplan: which songs (and sermon) to look for, in order, with planned times.

Sources: the ChurchTools API (an event id; works for the test and the production instance) or
the prototype's songs export (data/import/songs.prototype.json), which has the 7 services the
prototype timed by hand.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path


@dataclass
class AgendaItem:
    key: str  # agenda item id, as the extension keys timings
    title: str
    kind: str  # "song" or "sermon"
    planned_offset: float | None  # seconds after the service's start
    planned_duration: float | None


@dataclass
class Agenda:
    source: str
    event_id: int | None
    start: str | None
    name: str | None
    items: list[AgendaItem] = field(default_factory=list)
    youtube_video_id: str | None = None

    @property
    def songs(self) -> list[AgendaItem]:
        return [item for item in self.items if item.kind == "song"]


_SONG_TITLE = re.compile(r"^(Lied\b|FJ[1-6]\b|Rot\b|Grün\b)", re.IGNORECASE)
_SERMON = re.compile(r"^predigt\b", re.IGNORECASE)


def _parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def kind_of(item: dict) -> str | None:
    """Same rules as the extension (src/catalog/build.ts autoSegmentKind)."""
    kind = item.get("type")
    if kind == "song" and (item.get("song") or {}).get("songId") is not None:
        return "song"
    if kind not in {"text", "normal"}:
        return None
    title = (item.get("title") or "").strip()
    responsible = ((item.get("responsible") or {}).get("text") or "")
    if _SERMON.match(title) or "[predigt]" in responsible.lower():
        return "sermon"
    return "song" if _SONG_TITLE.match(title) else None


def from_churchtools(event: dict, agenda: dict) -> Agenda:
    start = event.get("startDate")
    start_dt = _parse_iso(start) if start else None
    result = Agenda("churchtools", event.get("id"), start, event.get("name"))
    for item in sorted(agenda.get("items", []), key=lambda i: i.get("position", 0)):
        kind = kind_of(item)
        if not kind:
            continue
        title = (item.get("song") or {}).get("title") or item.get("title") or ""
        offset = None
        if start_dt and item.get("start"):
            offset = (_parse_iso(item["start"]) - start_dt).total_seconds()
        result.items.append(AgendaItem(str(item["id"]), title, kind, offset, item.get("duration") or None))
    return result


class ChurchTools:
    """Minimal read-only API client. Auth: a login token (Authorization: Login <token>)."""

    def __init__(self, url: str, token: str | None):
        self.base = url.rstrip("/")
        if not self.base.startswith("https://"):
            self.base = "https://" + self.base
        self.token = token

    def request(self, method: str, path: str, body: dict | None = None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(
            f"{self.base}/api{path}", data=data, method=method, headers={"Accept": "application/json"}
        )
        if data is not None:
            request.add_header("Content-Type", "application/json")
        if self.token:
            request.add_header("Authorization", f"Login {self.token}")
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                raw = response.read()
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "replace")[:300]
            raise RuntimeError(f"ChurchTools {method} {path}: HTTP {error.code} {detail}") from None
        return json.loads(raw).get("data") if raw else None

    def get(self, path: str):
        return self.request("GET", path)

    def post(self, path: str, body: dict):
        return self.request("POST", path, body)

    def put(self, path: str, body: dict):
        return self.request("PUT", path, body)

    def agenda(self, event_id: int) -> Agenda:
        return from_churchtools(self.get(f"/events/{event_id}"), self.get(f"/events/{event_id}/agenda"))


def churchtools_from_env() -> ChurchTools:
    url = os.environ.get("CT_URL")
    if not url:
        raise SystemExit("CT_URL fehlt (z. B. in tools/segment-finder/.env: CT_URL=https://example.church.tools)")
    return ChurchTools(url, os.environ.get("CT_TOKEN"))


def load_dotenv(path: Path) -> None:
    """KEY=value lines; values already in the environment win."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def prototype_services(path: Path) -> list[Agenda]:
    data = json.loads(path.read_text(encoding="utf-8"))
    services = []
    for service in data["services"]:
        start = _parse_iso(service["startTime"])
        agenda = Agenda("prototype", service.get("eventId"), service["startTime"], service.get("eventName"))
        agenda.youtube_video_id = service.get("youtubeVideoId")
        for song in service["songs"]:
            offset = None
            if song.get("plannedStart"):
                hours, minutes = (int(x) for x in song["plannedStart"].split(":"))
                planned = start.replace(hour=hours, minute=minutes, second=0)
                offset = (planned - start).total_seconds()
            agenda.items.append(
                AgendaItem(str(song["agendaItemId"]), song["title"], "song", offset, song.get("plannedDurationSec") or None)
            )
        services.append(agenda)
    return services
