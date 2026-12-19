import json
from pathlib import Path

import numpy as np
import pytest

from segfinder.agenda import AgendaItem, from_churchtools, kind_of, prototype_services
from segfinder.align import align, find_sermon
from segfinder.detect import ENVELOPE_HOP_SEC, merge_labels
from segfinder.evaluate import compare, summary
from segfinder.pieces import build_pieces, dip_splits, loudness_db, music_runs
from segfinder.run import gain_for
from segfinder.youtube import video_id

REPO = Path(__file__).resolve().parents[3]
SONGS = REPO / "data/import/songs.prototype.json"
TRUTH = REPO / "data/import/timings.prototype.json"


def test_video_id_from_urls():
    assert video_id("testVideo04") == "testVideo04"
    assert video_id("https://www.youtube.com/watch?v=testVideo04&t=12") == "testVideo04"
    assert video_id("https://youtu.be/testVideo04") == "testVideo04"
    assert video_id("https://www.youtube.com/live/testVideo04?si=x") == "testVideo04"
    with pytest.raises(ValueError):
        video_id("kein video")


def test_merge_labels_joins_chunks_and_gender():
    merged = merge_labels([("music", 0, 900), ("music", 900, 950), ("male", 950, 960), ("female", 960, 970)])
    assert merged == [("music", 0, 950), ("speech", 950, 970)]


def test_music_runs_glue_short_breaks_and_drop_crumbs():
    timeline = [("music", 0, 100), ("noise", 100, 101), ("music", 101, 200), ("speech", 200, 300), ("music", 300, 303)]
    assert music_runs(timeline) == [(0, 200)]


def flat_power(seconds: float, level_db: float = -20.0) -> np.ndarray:
    return np.full(int(seconds / ENVELOPE_HOP_SEC), 10 ** (level_db / 10))


def test_dip_split_between_two_songs_played_without_pause():
    power = flat_power(600)
    power[int(300 / ENVELOPE_HOP_SEC) : int(302 / ENVELOPE_HOP_SEC)] = 10 ** (-45 / 10)
    cuts = dip_splits(power, 0, 600)
    assert len(cuts) == 1 and 299 <= cuts[0][0] <= 303 and cuts[0][1] > 20


def test_no_dip_split_in_steady_music():
    assert dip_splits(flat_power(600), 0, 600) == []


def test_loudness_and_gain():
    power = flat_power(100, -14.0)
    assert loudness_db(power, 0, 100) == pytest.approx(-14.0, abs=0.01)
    assert gain_for(-14.0, -20.0) == -6.0
    assert gain_for(-25.0, -20.0) == 0.0  # never louder
    assert gain_for(None, -20.0) == 0.0


def test_kind_of_agenda_items():
    assert kind_of({"type": "song", "song": {"songId": 4}}) == "song"
    assert kind_of({"type": "text", "title": "Predigt: Psalm 23"}) == "sermon"
    assert kind_of({"type": "normal", "title": "FJ5, 126 - Ich folge dir"}) == "song"
    assert kind_of({"type": "header", "title": "Lobpreis"}) is None
    assert kind_of({"type": "text", "title": "Begrüßung"}) is None


def test_from_churchtools_offsets():
    agenda = from_churchtools(
        {"id": 2, "startDate": "2025-01-26T09:00:00Z", "name": "Gottesdienst"},
        {"items": [
            {"id": 17, "type": "song", "position": 3, "title": "", "start": "2025-01-26T09:05:00Z", "duration": 240,
             "song": {"songId": 44, "title": "FJ1, 037 - Awesome God"}},
            {"id": 30, "type": "text", "position": 7, "title": "Predigt", "start": "2025-01-26T09:16:00Z", "duration": 1800},
        ]},
    )
    assert [(i.key, i.title, i.kind, i.planned_offset) for i in agenda.items] == [
        ("17", "FJ1, 037 - Awesome God", "song", 300.0),
        ("30", "Predigt", "sermon", 960.0),
    ]


def simulate(agenda, truth, prelude=True):
    """A recording as the detector would see it: the hand-timed songs as music (songs that touch
    share one music run, separated only by a loudness dip), speech in between, plus a prelude."""
    vid = agenda.youtube_video_id
    spans = sorted((v["startSec"], v["endSec"]) for v in truth.values() if isinstance(v, dict) and v["youtubeVideoId"] == vid)
    end = spans[-1][1] + 300
    power = flat_power(end, -18.0)
    timeline, cursor = [], 0.0
    if prelude and spans[0][0] > 200:
        timeline += [("music", 20, 140), ("speech", 140, spans[0][0])]
        cursor = spans[0][0]
    for start, stop in spans:
        if start > cursor + 3:
            timeline.append(("speech", cursor, start))
        else:
            a = int(start / ENVELOPE_HOP_SEC)
            power[a - 10 : a + 10] = 10 ** (-48 / 10)
        timeline.append(("music", max(start, cursor), stop))
        cursor = stop
    timeline.append(("speech", cursor, end))
    return merge_labels([(l, a, b) for l, a, b in timeline if b > a]), power


@pytest.mark.parametrize("agenda", [a for a in prototype_services(SONGS)], ids=lambda a: a.start[:10])
def test_alignment_on_simulated_prototype_services(agenda):
    truth = json.loads(TRUTH.read_text(encoding="utf-8"))
    if not any(isinstance(v, dict) and v["youtubeVideoId"] == agenda.youtube_video_id for v in truth.values()):
        pytest.skip("keine Handzeiten")
    timeline, power = simulate(agenda, truth)
    placements, _ = align(agenda.songs, build_pieces(timeline, power))
    suggestions = [{"key": p.item.key, "kind": "song", "startSec": p.start, "endSec": p.end} for p in placements]
    checks = compare(truth, agenda.youtube_video_id, suggestions, {})
    counts = summary(checks)
    # The plan alone can't always tell which of two candidates is the song: a prelude a few
    # minutes before the first song, or a planned song that wasn't marked. Allow one miss.
    assert counts["genau"] >= len(checks) - 1, [(c.key, c.verdict, c.start_error, c.end_error) for c in checks]


def test_alignment_leaves_out_a_song_that_was_not_played():
    songs = [AgendaItem(str(k), f"Lied {k}", "song", off, 240) for k, off in [(1, 600), (2, 840), (3, 3600)]]
    timeline = [("speech", 0, 900), ("music", 900, 1140), ("speech", 1140, 3800), ("music", 3800, 4050), ("speech", 4050, 4500)]
    placements, _ = align(songs, build_pieces(timeline, None))
    assert [(p.item.key, p.start) for p in placements] == [("1", 900), ("3", 3800)]


def test_find_sermon_skips_song_overlaps():
    assert find_sermon([(0, 100), (1000, 2800), (3000, 3500)], []) == (1000, 2800)
    assert find_sermon([(0, 300)], []) is None


# --- Real detection results of the 7 prototype services (tests/data, exported from .cache) ---

from segfinder import testdata  # noqa: E402
from segfinder.run import gain_for as _gain_for  # noqa: E402

REAL = testdata.available()


@pytest.mark.skipif(not REAL, reason="keine Testdaten in tests/data")
def test_real_recordings_accuracy_floor():
    """Regression floor, measured 2026-12-19 with the defaults: 21 exact, 3 roughly, 5 wrong of 29.

    The wrong ones are cases the Ablauf's timing can't settle (three songs started one music
    block later than planned; a song and the next one marked as one)."""
    truth = json.loads(TRUTH.read_text(encoding="utf-8"))
    agendas = {a.youtube_video_id: a for a in prototype_services(SONGS)}
    counts = {"genau": 0, "ungefähr": 0, "falsch": 0, "fehlt": 0}
    for vid in REAL:
        timeline, power = testdata.load(vid)
        placements, _ = align(agendas[vid].songs, build_pieces(timeline, power))
        suggestions = [{"key": p.item.key, "kind": "song", "startSec": p.start, "endSec": p.end} for p in placements]
        for key, value in summary(compare(truth, vid, suggestions, {})).items():
            counts[key] += value
    assert counts["genau"] >= 21 and counts["falsch"] <= 5, counts


@pytest.mark.skipif(not REAL, reason="keine Testdaten in tests/data")
def test_real_recordings_gain_matches_hand_gains():
    truth = json.loads(TRUTH.read_text(encoding="utf-8"))
    errors = []
    for vid in REAL:
        _, power = testdata.load(vid)
        for value in truth.values():
            if isinstance(value, dict) and value["youtubeVideoId"] == vid and "gainDb" in value:
                suggested = _gain_for(loudness_db(power, value["startSec"], value["endSec"]), -23.5)
                errors.append(abs(suggested - value["gainDb"]))
    assert errors and max(errors) <= 1.0 and sum(errors) / len(errors) < 0.5


# --- Upload into the extension's key-value store ---

from segfinder.ctstore import ExtensionStore, suggestion_entry  # noqa: E402


class FakeCt:
    def __init__(self):
        self.categories = [{"id": 5, "shorty": "recordings"}]
        self.values = {5: [{"id": 50, "value": json.dumps({"version": 1, "eventId": 2, "youtubeVideoId": "abcdefghijk", "timings": {}})}]}
        self.calls = []

    def get(self, path):
        if path == "/custommodules":
            return [{"id": 11, "shorty": "lobpreis-jukebox"}]
        if path == "/custommodules/11/customdatacategories":
            return self.categories
        category = int(path.split("/")[4])
        return self.values.get(category, [])

    def post(self, path, body):
        self.calls.append(("POST", path, body))
        if path.endswith("customdatacategories"):
            self.categories.append({"id": 6, "shorty": body["shorty"]})
            return {"id": 6}
        category = int(path.split("/")[4])
        self.values.setdefault(category, []).append({"id": 60, "value": body["value"]})
        return {"id": 60}

    def put(self, path, body):
        self.calls.append(("PUT", path, body))
        return {}


def test_upload_creates_category_then_replaces_value():
    ct = FakeCt()
    store = ExtensionStore(ct, "lobpreis-jukebox")
    assert [r["eventId"] for r in store.recordings()] == [2]
    entry = suggestion_entry(2, "abcdefghijk", [
        {"key": "17", "agendaItemId": 17, "kind": "song", "startSec": 10.0, "endSec": 200.0, "gainDb": -3.0, "confidence": "high"},
        {"key": "music1", "kind": "music", "startSec": 300.0, "endSec": 400.0, "gainDb": 0, "confidence": "low"},
    ])
    assert entry["items"] == {"17": {"kind": "song", "startSec": 10.0, "endSec": 200.0, "gainDb": -3.0, "confidence": "high"}}
    assert store.save_suggestion(entry) == "neu"
    assert ct.calls[0][0] == "POST" and ct.calls[0][2]["shorty"] == "suggestions" and ct.calls[0][2]["customModuleId"] == 11
    assert store.save_suggestion(entry) == "ersetzt"
    assert ct.calls[-1][0] == "PUT" and ct.calls[-1][1].endswith("/6/customdatavalues/60")
