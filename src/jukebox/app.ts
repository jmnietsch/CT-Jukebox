import { setPageTitle } from "../utils/pageTitle";
import type { Song, SongFilters, UrlState } from "./data/types";
import { nextSong, previousSong, filterSongs } from "./lib/songs";
import { DEFAULT_URL_STATE, parseUrlState, serializeUrlState } from "./lib/urlState";
import { YouTubeController, type PlayerProgress } from "./player/youtube";
import { $, textElement } from "./ui/dom";
import { createFilters } from "./ui/filters";
import { displayName, formatDate, teamText } from "./ui/format";
import { createTimeline } from "./ui/timeline";
import { createTransport } from "./ui/transport";
import { countVersions, renderSongList } from "./ui/songList";
import { attachShortcuts, SEEK_STEP_SECONDS } from "./ui/shortcuts";
import { initThemeToggle } from "./ui/theme";
import { appName } from "../utils/appName";
import { escapeHtml } from "./ui/format";
import { focusWords, type FocusWords } from "./lib/focus";
import "./styles/base.css";
import "./styles/app.css";
import { t } from "../i18n/i18n";

export interface JukeboxOptions {
  songs: Song[];
  /** Link target of the brand in the header. */
  homeHref: string;
  /** Shown when there is nothing to play yet. */
  emptyMessage: string;
  /** Link to the admin view, only for people who may build the catalog. */
  adminHref?: string | null;
  /** Wording for the main focus (songs or sermons); songs when left out. */
  words?: FocusWords;
}

/**
 * The listener page, ported from Youtube_Jukebox src/main.ts. Data now comes from the
 * published catalog (see catalog/toJukebox.ts) instead of songs.json/timings.json, and the
 * video description card is left out (no description data in ChurchTools yet).
 */
export function mountJukebox(app: HTMLElement, options: JukeboxOptions): void {
  const words = options.words ?? focusWords("songs");
  const appTitle = escapeHtml(appName());
  app.innerHTML = `
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="${options.homeHref}" aria-label="${escapeHtml(t("{name} Startseite", { name: appName() }))}" data-app-name data-app-name-label="${escapeHtml(t("Startseite"))}">${appTitle}</a>
        <div class="header-actions">
          <label class="search-box">
            <span class="sr-only">${escapeHtml(words.searchLabel)}</span>
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg>
            <input id="song-search" type="search" placeholder="${escapeHtml(words.searchPlaceholder)}" autocomplete="off" />
          </label>
          <button id="theme-toggle" class="button button-header button-icon" type="button"></button>
          <a id="admin-link" class="button button-header" hidden>${escapeHtml(t("Verwaltung"))}</a>
        </div>
      </div>
    </header>
    <main class="page-layout">
      <section class="main-column" aria-label="${escapeHtml(words.current)}">
        <section class="now-playing" aria-live="polite">
          <p id="now-label" class="eyebrow">${escapeHtml(t("Ausgewählt"))}</p>
          <h1 id="current-title" data-app-name>${appTitle}</h1>
          <p id="current-meta" class="current-meta"></p>
        </section>
        <div id="player" class="player-frame" aria-label="${escapeHtml(t("YouTube-Videoplayer"))}"></div>
        <p id="player-message" class="banner player-message" role="alert"></p>
        <section id="transport" class="card transport" aria-label="${escapeHtml(t("Steuerung der Wiedergabe"))}"></section>
        <section id="timeline-card" class="card timeline-card"></section>
      </section>
      <aside class="sidebar card" aria-label="${escapeHtml(words.list)}">
        <div id="filters" class="filters"></div>
        <section class="song-list-section" aria-labelledby="list-heading">
          <div class="list-heading-row">
            <h2 id="list-heading">${escapeHtml(t("Alle {many}", { many: words.many }))}</h2>
            <span id="result-count" class="result-count"></span>
          </div>
          <ul id="song-list" class="song-list"></ul>
        </section>
      </aside>
    </main>
  `;

  initThemeToggle($("#theme-toggle") as HTMLButtonElement);

  const searchInput = $("#song-search") as HTMLInputElement;
  const currentTitle = $("#current-title");
  const currentMeta = $("#current-meta");
  const nowLabel = $("#now-label");
  const playerElement = $("#player");
  const playerMessage = $("#player-message");
  const songListElement = $("#song-list");
  const state: UrlState = { ...DEFAULT_URL_STATE };
  const songs: Song[] = options.songs;
  const versionCounts = countVersions(songs);
  let currentSong: Song | null = null;
  let shuffle = false;
  let player: YouTubeController | null = null;
  let isPlaying = false;
  let lastTime = 0;
  let autoplay = false;
  try {
    autoplay = localStorage.getItem("autoplay") === "true";
  } catch {
    // Storage unavailable: autoplay stays off.
  }

  const transport = createTransport($("#transport"), {
    onPrevious: () => advanceSong("previous", autoplay || isPlaying),
    onNext: () => advanceSong("next", autoplay || isPlaying),
    onPlayPause: () => (isPlaying ? player?.pause() : player?.play()),
    onMute: () => player?.toggleMute(),
    onVolume: (volume) => player?.setVolume(volume),
    onSeek: (seconds) => player?.seekTo(seconds),
    onShuffle: () => {
      shuffle = !shuffle;
      transport.setShuffle(shuffle);
      renderCurrentSong();
    },
    onAutoplay: () => {
      autoplay = !autoplay;
      transport.setAutoplay(autoplay);
      try {
        localStorage.setItem("autoplay", String(autoplay));
      } catch {
        // Storage may be unavailable; the toggle still works for this session.
      }
      renderCurrentSong();
    },
  }, words);
  transport.setAutoplay(autoplay);
  transport.setShuffle(shuffle);

  // Jumping within the service behaves like a manual skip: keep playing if playing.
  const timeline = createTimeline($("#timeline-card"), (song) => {
    if (song.agendaItemId !== currentSong?.agendaItemId) selectSong(song, autoplay || isPlaying);
  }, words);

  const filters = createFilters($("#filters"), {
    onChange: (key, value) => updateFilter(key, value),
    onReset: resetFilters,
  }, words);

  function filteredSongs(): Song[] {
    return filterSongs(songs, state);
  }

  function hasActiveFilters(): boolean {
    return Boolean(state.date || state.team || state.title || state.query);
  }

  function writeUrl(push = false): void {
    const hash = serializeUrlState(state);
    if (window.location.hash === hash) return;
    const method = push ? "pushState" : "replaceState";
    window.history[method](null, "", `${window.location.pathname}${window.location.search}${hash}`);
  }

  function renderCurrentSong(): void {
    if (!currentSong) {
      currentTitle.removeAttribute("data-app-name");
      currentTitle.textContent = words.noneSelected;
      currentMeta.textContent = "";
      setPageTitle();
      transport.setUpNext("Danach automatisch: –");
      timeline.render(songs, null, 0);
      return;
    }

    const name = displayName(currentSong.title);
    const team = teamText(currentSong.team);
    currentTitle.removeAttribute("data-app-name");
    currentTitle.textContent = name.title;
    currentMeta.replaceChildren();
    if (name.reference) currentMeta.append(textElement("span", name.reference, "current-ref"));
    currentMeta.append(
      [t("Gottesdienst {date}", { date: formatDate(currentSong.date) }), team ? `${words.teamPrefix}: ${team}` : null].filter(Boolean).join(" · "),
    );
    setPageTitle(name.title);
    const next = nextSong(currentSong.agendaItemId, filteredSongs(), shuffle);
    const nextTitle = next ? displayName(next.title).title : "–";
    transport.setUpNext(t(autoplay ? "Danach automatisch: {title}" : "Als Nächstes: {title}", { title: nextTitle }));
    renderTimeline();
  }

  function renderTimeline(): void {
    timeline.render(songs, currentSong, player?.duration ?? 0);
  }

  function renderSongs(): void {
    const visible = filteredSongs();
    $("#result-count").textContent = String(visible.length);
    $("#list-heading").textContent = state.title ? t("Alle Versionen: {title}", { title: displayName(state.title).title }) : t("Alle {many}", { many: words.many });
    renderSongList(
      songListElement,
      {
        songs: visible,
        currentId: currentSong?.agendaItemId ?? null,
        titleFilter: state.title,
        hasFilters: hasActiveFilters(),
        versionCounts,
        words,
      },
      {
        onPlay: (song) => {
          selectSong(song, true);
          playerElement.scrollIntoView({ behavior: "smooth", block: "center" });
        },
        onToggleVersions: (song) => updateFilter("title", state.title === song.title ? null : song.title),
        onReset: resetFilters,
      },
    );
  }

  function render(): void {
    searchInput.value = state.query;
    filters.update(songs, state);
    renderSongs();
    renderCurrentSong();
  }

  function updateFilter<Key extends keyof SongFilters>(key: Key, value: SongFilters[Key]): void {
    Object.assign(state, { [key]: value });
    render();
    writeUrl();
  }

  function resetFilters(): void {
    Object.assign(state, { date: null, team: null, title: null, query: "" });
    render();
    writeUrl();
  }

  function selectSong(song: Song, play: boolean, pushUrl = true): void {
    currentSong = song;
    state.song = song.agendaItemId;
    player?.setSong(song, play);
    render();
    writeUrl(pushUrl);
  }

  function advanceSong(direction: "next" | "previous", play: boolean): void {
    const list = filteredSongs();
    const target = direction === "next"
      ? nextSong(currentSong?.agendaItemId ?? null, list, shuffle)
      : previousSong(currentSong?.agendaItemId ?? null, list);
    if (target) selectSong(target, play);
  }

  function applyUrlState(): void {
    Object.assign(state, parseUrlState(window.location.hash));
    const requested = songs.find((song) => song.agendaItemId === state.song);
    currentSong = requested ?? songs.find((song) => song.startSec !== null) ?? songs[0] ?? null;
    state.song = currentSong?.agendaItemId ?? null;
    render();
    player?.setSong(currentSong);
    writeUrl();
  }

  /** Neutral empty state: nothing published yet is not an error. */
  function showEmpty(message: string): void {
    const card = document.createElement("section");
    card.className = "card empty-catalog";
    card.append(textElement("h2", words.noneYet), textElement("p", message));
    if (options.adminHref) {
      const link = textElement("a", t("Zur Verwaltung"), "button button-primary");
      link.href = options.adminHref;
      card.append(link);
    }
    app.querySelector(".page-layout")?.replaceChildren(card);
  }

  function onProgress(progress: PlayerProgress): void {
    isPlaying = progress.playing;
    nowLabel.textContent = isPlaying ? t("Jetzt läuft") : t("Ausgewählt");
    lastTime = progress.time;
    transport.updateProgress(currentSong, progress);
  }

  function start(): void {
    if (songs.length === 0) {
      showEmpty(options.emptyMessage);
      return;
    }

    applyUrlState();
    player = new YouTubeController(
      playerElement,
      () => {
        // Only continue on its own when autoplay is on; otherwise stop at the end.
        if (autoplay) advanceSong("next", true);
      },
      () => renderTimeline(),
      (message) => {
        playerMessage.textContent = message;
      },
      onProgress,
    );
    player.setSong(currentSong);
    render();

    searchInput.addEventListener("input", () => updateFilter("query", searchInput.value));
    window.addEventListener("popstate", applyUrlState);
    window.addEventListener("beforeunload", () => player?.destroy(), { once: true });

    attachShortcuts((action) => {
      switch (action) {
        case "toggle-play":
          if (isPlaying) player?.pause();
          else player?.play();
          break;
        case "seek-back":
          player?.seekTo(lastTime - SEEK_STEP_SECONDS);
          break;
        case "seek-forward":
          player?.seekTo(lastTime + SEEK_STEP_SECONDS);
          break;
        case "next":
          advanceSong("next", autoplay || isPlaying);
          break;
        case "previous":
          advanceSong("previous", autoplay || isPlaying);
          break;
        case "toggle-mute":
          player?.toggleMute();
          break;
        case "focus-search":
          searchInput.focus();
          searchInput.select();
          break;
      }
    });
  }

  const adminLink = $("#admin-link") as HTMLAnchorElement;
  if (options.adminHref) {
    adminLink.href = options.adminHref;
    adminLink.hidden = false;
  }

  start();
}
