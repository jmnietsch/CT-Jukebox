"""Writes suggestions into the extension's key-value store (category "suggestions"), where the
editor picks them up as marks to check. Reads the "recordings" category to find the services
that have a recording. Same layout as the extension (src/store/kv.ts): one JSON value per
service, carrying its eventId; the value limit is 10,000 characters.

Rights the token's user needs on the extension: see categories and data of "Aufnahmen" and
"Vorschläge", and create/edit data in "Vorschläge" (an admin has all of them).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

from .agenda import ChurchTools

SUGGESTIONS = {
    "shorty": "suggestions",
    "name": "Vorschläge",
    "description": "Vom Segment-Finder gefundene Zeitmarken je Gottesdienst (nur Jukebox-Admins)",
}
MAX_VALUE_LENGTH = 10000


class ExtensionStore:
    def __init__(self, ct: ChurchTools, key: str):
        self.ct = ct
        modules = ct.get("/custommodules") or []
        module = next((m for m in modules if m.get("shorty") == key), None)
        if module is None:
            raise SystemExit(
                f"Erweiterung „{key}“ nicht gefunden (oder keine Rechte). Schlüssel mit CT_EXTENSION_KEY setzen."
            )
        self.module_id = module["id"]
        self.base = f"/custommodules/{module['id']}/customdatacategories"
        self._categories: dict[str, int] | None = None

    def category_id(self, shorty: str, create: bool = False) -> int | None:
        if self._categories is None:
            self._categories = {c["shorty"]: c["id"] for c in self.ct.get(self.base) or []}
        if shorty in self._categories:
            return self._categories[shorty]
        if not create:
            return None
        created = self.ct.post(self.base, {"customModuleId": self.module_id, **SUGGESTIONS})
        self._categories[shorty] = created["id"]
        return created["id"]

    def values(self, shorty: str) -> list[tuple[int, dict]]:
        category = self.category_id(shorty)
        if category is None:
            return []
        result = []
        for value in self.ct.get(f"{self.base}/{category}/customdatavalues") or []:
            try:
                data = json.loads(value.get("value") or "")
            except ValueError:
                continue
            if isinstance(data, dict):
                result.append((value["id"], data))
        return result

    def recordings(self) -> list[dict]:
        """The extension's recording entries (eventId, youtubeVideoId, timings, …)."""
        return [data for _, data in self.values("recordings") if isinstance(data.get("eventId"), int)]

    def save_suggestion(self, entry: dict) -> str:
        category = self.category_id("suggestions", create=True)
        value = json.dumps(entry, ensure_ascii=False, separators=(",", ":"))
        if len(value) > MAX_VALUE_LENGTH:
            raise RuntimeError(f"Vorschlag zu groß für den Datenspeicher ({len(value)} Zeichen)")
        existing = next((vid for vid, data in self.values("suggestions") if data.get("eventId") == entry["eventId"]), None)
        path = f"{self.base}/{category}/customdatavalues"
        body = {"dataCategoryId": category, "value": value}
        if existing is not None:
            self.ct.put(f"{path}/{existing}", body)
            return "ersetzt"
        self.ct.post(path, body)
        return "neu"


def suggestion_entry(event_id: int, video_id: str, suggestions: list[dict], now: datetime | None = None) -> dict:
    """What the editor reads (src/store/suggestions.ts): marks keyed like the timings."""
    now = now or datetime.now(timezone.utc)
    items = {}
    for s in suggestions:
        if not s.get("agendaItemId"):
            continue
        items[s["key"]] = {
            "kind": s["kind"],
            "startSec": s["startSec"],
            "endSec": s["endSec"],
            "gainDb": s["gainDb"],
            "confidence": s["confidence"],
        }
    return {
        "version": 1,
        "eventId": event_id,
        "youtubeVideoId": video_id,
        "createdAt": now.isoformat(timespec="seconds"),
        "source": "segment-finder",
        "items": items,
    }
