"""YouTube video ids and the audio download (yt-dlp), cached per video."""

from __future__ import annotations

import re
from pathlib import Path

_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_PATTERNS = [
    re.compile(r"(?:v=|/live/|/shorts/|/embed/|youtu\.be/)([A-Za-z0-9_-]{11})"),
]


def video_id(value: str) -> str:
    """Accepts a bare id or any usual YouTube URL."""
    value = value.strip()
    if _ID.match(value):
        return value
    for pattern in _PATTERNS:
        match = pattern.search(value)
        if match:
            return match.group(1)
    raise ValueError(f"Keine YouTube-Video-ID erkannt: {value!r}")


def cached_audio(cache_dir: Path, vid: str) -> Path | None:
    for path in sorted(cache_dir.glob(f"{vid}.*")):
        if path.suffix in {".m4a", ".webm", ".opus", ".mp3", ".ogg", ".wav", ".mka"}:
            return path
    return None


def download_audio(vid: str, cache_dir: Path, quiet: bool = False) -> tuple[Path, dict]:
    """Downloads the best audio-only stream once; later runs use the cached file.

    Returns the file and the video's metadata (title, duration, live start) when it was fetched.
    """
    cache_dir.mkdir(parents=True, exist_ok=True)
    existing = cached_audio(cache_dir, vid)
    if existing:
        return existing, {}

    import yt_dlp  # imported late so tests and --help work without it

    options = {
        # Audio only, smallest good stream; m4a needs no re-encoding for ffmpeg.
        "format": "bestaudio[ext=m4a]/bestaudio/best",
        "outtmpl": str(cache_dir / "%(id)s.%(ext)s"),
        "quiet": quiet,
        "noprogress": quiet,
        "noplaylist": True,
        # YouTube's media servers often time out on the first connect; retry generously.
        "socket_timeout": 60,
        "retries": 10,
        "fragment_retries": 10,
    }
    info = None
    for attempt in range(1, 6):
        try:
            with yt_dlp.YoutubeDL(options) as ydl:
                info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=True)
            break
        except yt_dlp.utils.DownloadError as error:
            if attempt == 5:
                raise
            print(f"  Download fehlgeschlagen ({error}); neuer Versuch {attempt + 1}/5 …")
    path = cached_audio(cache_dir, vid)
    if path is None:
        raise RuntimeError(f"Download von {vid} lieferte keine Audiodatei")
    meta = {
        "title": info.get("title"),
        "durationSec": info.get("duration"),
        "liveStart": info.get("release_timestamp") or info.get("timestamp"),
    }
    return path, meta
