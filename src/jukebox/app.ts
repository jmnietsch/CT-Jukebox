import { setPageTitle } from '../utils/pageTitle';
import type { Song, SongFilters, UrlState } from './data/types';
import { nextSong, previousSong, filterSongs } from './lib/songs';
import { DEFAULT_URL_STATE, parseUrlState, serializeUrlState } from './lib/urlState';
import { YouTubeController, type PlayerProgress } from './player/youtube';
import { $, textElement } from './ui/dom';
import { createFilters } from './ui/filters';
import { displayName, formatDate, teamText } from './ui/format';
import { createTimeline } from './ui/timeline';
import { createTransport } from './ui/transport';
import { countVersions, renderSongList } from './ui/songList';
import { attachShortcuts, SEEK_STEP_SECONDS } from './ui/shortcuts';
import { initThemeToggle } from './ui/theme';
import { appName } from '../utils/appName';
import { escapeHtml } from './ui/format';
import { jukeboxMode, type JukeboxMode, type ModeId } from '../modes';
import './styles/base.css';
import './styles/app.css';
import { t } from '../i18n/i18n';

export interface JukeboxOptions {
    /** The segments of all modes; each mode shows its own kinds. */
    songs: Song[];
    /** Link target of the brand in the header. */
    homeHref: string;
    /** Shown when there is nothing to play yet. */
    emptyMessage: string;
    /** Link to the admin view, only for people who may build the catalog. */
    adminHref?: string | null;
    /** What listeners can switch between; only songs when left out. */
    modes?: readonly JukeboxMode[];
    /** The mode a link without one opens; the first when left out. */
    startMode?: ModeId;
}

const NO_FILTERS: SongFilters = { date: null, team: null, title: null, query: '' };

/** The first segment with a time mark, else the first at all. */
function firstMarked(songs: Song[]): Song | null {
    return songs.find((song) => song.startSec !== null) ?? songs[0] ?? null;
}

/**
 * The listener page. Its songs come from the published catalog (see catalog/toJukebox.ts).
 */
export function mountJukebox(app: HTMLElement, options: JukeboxOptions): void {
    const offered = options.modes?.length ? options.modes : [jukeboxMode('songs')];
    const songsOf = (mode: JukeboxMode) => options.songs.filter((song) => mode.kinds.includes(song.kind ?? 'song'));
    const byId = (list: readonly JukeboxMode[], id: string | null | undefined) => list.find((mode) => mode.id === id);
    // A mode without anything to play is not offered: it would only lead to an empty page.
    const modes = offered.filter((mode) => songsOf(mode).length > 0);
    const startMode = byId(modes, options.startMode) ?? modes[0] ?? byId(offered, options.startMode) ?? offered[0];
    let words = startMode;
    const appTitle = escapeHtml(appName());
    app.innerHTML = `
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="${options.homeHref}" aria-label="${escapeHtml(t('{name} Startseite', { name: appName() }))}" data-app-name data-app-name-label="${escapeHtml(t('Startseite'))}">${appTitle}</a>
        <nav id="mode-switch" class="mode-switch" aria-label="${escapeHtml(t('Auswahl'))}" hidden></nav>
        <div class="header-actions">
          <label class="search-box">
            <span id="search-label" class="sr-only"></span>
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg>
            <input id="song-search" type="search" autocomplete="off" />
          </label>
          <button id="theme-toggle" class="button button-header button-icon" type="button"></button>
          <a id="admin-link" class="button button-header" hidden>${escapeHtml(t('Verwaltung'))}</a>
        </div>
      </div>
    </header>
    <main class="page-layout">
      <section class="main-column">
        <section class="now-playing" aria-live="polite">
          <p id="now-label" class="eyebrow">${escapeHtml(t('Ausgewählt'))}</p>
          <h1 id="current-title" data-app-name>${appTitle}</h1>
          <p id="current-meta" class="current-meta"></p>
        </section>
        <div id="player" class="player-frame" aria-label="${escapeHtml(t('YouTube-Videoplayer'))}"></div>
        <p id="player-message" class="banner player-message" role="alert"></p>
        <section id="transport" class="card transport" aria-label="${escapeHtml(t('Steuerung der Wiedergabe'))}"></section>
        <section id="timeline-card" class="card timeline-card"></section>
      </section>
      <aside class="sidebar card">
        <div id="filters" class="filters"></div>
        <section class="song-list-section" aria-labelledby="list-heading">
          <div class="list-heading-row">
            <h2 id="list-heading"></h2>
            <span id="result-count" class="result-count"></span>
          </div>
          <ul id="song-list" class="song-list"></ul>
        </section>
      </aside>
    </main>
  `;

    initThemeToggle($('#theme-toggle') as HTMLButtonElement);

    const searchInput = $('#song-search') as HTMLInputElement;
    const currentTitle = $('#current-title');
    const currentMeta = $('#current-meta');
    const nowLabel = $('#now-label');
    const playerElement = $('#player');
    const playerMessage = $('#player-message');
    const songListElement = $('#song-list');
    const state: UrlState = { ...DEFAULT_URL_STATE };
    let songs: Song[] = [];
    let versionCounts = countVersions(songs);
    let currentSong: Song | null = null;
    let shuffle = false;
    let player: YouTubeController | null = null;
    let isPlaying = false;
    let lastTime = 0;
    let autoplay = false;
    try {
        autoplay = localStorage.getItem('autoplay') === 'true';
    } catch {
        // Storage unavailable: autoplay stays off.
    }

    const buildTransport = () =>
        createTransport(
            $('#transport'),
            {
                onPrevious: () => advanceSong('previous', autoplay || isPlaying),
                onNext: () => advanceSong('next', autoplay || isPlaying),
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
                        localStorage.setItem('autoplay', String(autoplay));
                    } catch {
                        // Storage may be unavailable; the toggle still works for this session.
                    }
                    renderCurrentSong();
                },
            },
            words,
        );

    // Jumping within the service behaves like a manual skip: keep playing if playing.
    const buildTimeline = () =>
        createTimeline(
            $('#timeline-card'),
            (song) => {
                if (song.agendaItemId !== currentSong?.agendaItemId) selectSong(song, autoplay || isPlaying);
            },
            words,
        );

    const buildFilters = () =>
        createFilters(
            $('#filters'),
            {
                onChange: (key, value) => updateFilter(key, value),
                onReset: resetFilters,
            },
            words,
        );

    let transport = buildTransport();
    let timeline = buildTimeline();
    let filters = buildFilters();
    const modeLinks = modes.length > 1 ? modes.map(modeLink) : [];
    $('#mode-switch').append(...modeLinks);
    $('#mode-switch').hidden = modeLinks.length === 0;
    showMode(startMode);

    /** A real link, so a mode can be copied, bookmarked or opened in a new tab. */
    function modeLink(mode: JukeboxMode): HTMLAnchorElement {
        const link = textElement('a', mode.many, 'mode-link');
        link.href = serializeUrlState({ ...DEFAULT_URL_STATE, mode: mode.id });
        link.dataset.mode = mode.id;
        link.addEventListener('click', (event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            switchMode(mode);
        });
        return link;
    }

    /** Puts the page into a mode: its segments and its wording. The player stays as it is. */
    function showMode(mode: JukeboxMode): void {
        words = mode;
        state.mode = modes.length > 1 ? mode.id : null;
        songs = songsOf(mode);
        versionCounts = countVersions(songs);
        $('#search-label').textContent = words.searchLabel;
        searchInput.placeholder = words.searchPlaceholder;
        $('.main-column', app).setAttribute('aria-label', words.current);
        $('.sidebar', app).setAttribute('aria-label', words.list);
        transport = buildTransport();
        transport.setAutoplay(autoplay);
        transport.setShuffle(shuffle);
        timeline = buildTimeline();
        filters = buildFilters();
        for (const link of modeLinks) {
            if (link.dataset.mode === mode.id) link.setAttribute('aria-current', 'true');
            else link.removeAttribute('aria-current');
        }
    }

    /**
     * The listener's switch: stops playback, clears the filters and selects a segment of the same
     * service, so the sermon of the service just listened to is one click away (and back).
     */
    function switchMode(mode: JukeboxMode): void {
        if (mode.id === words.id) return;
        const eventId = currentSong?.eventId;
        showMode(mode);
        Object.assign(state, NO_FILTERS);
        currentSong = firstMarked(songs.filter((song) => song.eventId === eventId)) ?? firstMarked(songs);
        state.song = currentSong?.agendaItemId ?? null;
        player?.setSong(currentSong);
        render();
        writeUrl(true);
    }

    function filteredSongs(): Song[] {
        return filterSongs(songs, state);
    }

    function hasActiveFilters(): boolean {
        return Boolean(state.date || state.team || state.title || state.query);
    }

    function writeUrl(push = false): void {
        const hash = serializeUrlState(state);
        if (window.location.hash === hash) return;
        const method = push ? 'pushState' : 'replaceState';
        window.history[method](null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }

    function renderCurrentSong(): void {
        if (!currentSong) {
            currentTitle.removeAttribute('data-app-name');
            currentTitle.textContent = words.noneSelected;
            currentMeta.textContent = '';
            setPageTitle();
            transport.setUpNext('Danach automatisch: –');
            timeline.render(songs, null, 0);
            return;
        }

        const title = displayName(currentSong.title);
        const team = teamText(currentSong.team);
        currentTitle.removeAttribute('data-app-name');
        currentTitle.textContent = title;
        currentMeta.replaceChildren();
        currentMeta.append(
            [
                t('Gottesdienst {date}', { date: formatDate(currentSong.date) }),
                team ? `${words.teamPrefix}: ${team}` : null,
            ]
                .filter(Boolean)
                .join(' · '),
        );
        setPageTitle(title);
        const next = nextSong(currentSong.agendaItemId, filteredSongs(), shuffle);
        const nextTitle = next ? displayName(next.title) : '–';
        transport.setUpNext(
            t(autoplay ? 'Danach automatisch: {title}' : 'Als Nächstes: {title}', { title: nextTitle }),
        );
        renderTimeline();
    }

    function renderTimeline(): void {
        timeline.render(songs, currentSong, player?.duration ?? 0);
    }

    function renderSongs(): void {
        const visible = filteredSongs();
        $('#result-count').textContent = String(visible.length);
        $('#list-heading').textContent = state.title
            ? t('Alle Versionen: {title}', { title: displayName(state.title) })
            : t('Alle {many}', { many: words.many });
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
                    playerElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
                },
                onToggleVersions: (song) => updateFilter('title', state.title === song.title ? null : song.title),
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
        Object.assign(state, NO_FILTERS);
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

    function advanceSong(direction: 'next' | 'previous', play: boolean): void {
        const list = filteredSongs();
        const target =
            direction === 'next'
                ? nextSong(currentSong?.agendaItemId ?? null, list, shuffle)
                : previousSong(currentSong?.agendaItemId ?? null, list);
        if (target) selectSong(target, play);
    }

    function applyUrlState(): void {
        const linked = parseUrlState(window.location.hash);
        const linkedMode = byId(modes, linked.mode);
        // Without a usable mode (a link from before there were modes, or to one that is switched
        // off), the linked segment decides.
        const mode =
            linkedMode ??
            [startMode, ...modes].find((entry) => songsOf(entry).some((song) => song.agendaItemId === linked.song)) ??
            startMode;
        if (mode.id !== words.id) showMode(mode);
        // The filters of a mode that is not offered would only empty the list.
        Object.assign(state, linked, linked.mode && !linkedMode ? NO_FILTERS : {}, {
            mode: modes.length > 1 ? mode.id : null,
        });
        const requested = songs.find((song) => song.agendaItemId === state.song);
        currentSong = requested ?? firstMarked(songs);
        state.song = currentSong?.agendaItemId ?? null;
        render();
        player?.setSong(currentSong);
        writeUrl();
    }

    /** Neutral empty state: nothing published yet is not an error. */
    function showEmpty(message: string): void {
        const card = document.createElement('section');
        card.className = 'card empty-catalog';
        card.append(textElement('h2', words.noneYet), textElement('p', message));
        if (options.adminHref) {
            const link = textElement('a', t('Zur Verwaltung'), 'button button-primary');
            link.href = options.adminHref;
            card.append(link);
        }
        app.querySelector('.page-layout')?.replaceChildren(card);
    }

    function onProgress(progress: PlayerProgress): void {
        isPlaying = progress.playing;
        nowLabel.textContent = isPlaying ? t('Jetzt läuft') : t('Ausgewählt');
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
                if (autoplay) advanceSong('next', true);
            },
            () => renderTimeline(),
            (message) => {
                playerMessage.textContent = message;
            },
            onProgress,
        );
        player.setSong(currentSong);
        render();

        searchInput.addEventListener('input', () => updateFilter('query', searchInput.value));
        window.addEventListener('popstate', applyUrlState);
        window.addEventListener('beforeunload', () => player?.destroy(), { once: true });

        attachShortcuts((action) => {
            switch (action) {
                case 'toggle-play':
                    if (isPlaying) player?.pause();
                    else player?.play();
                    break;
                case 'seek-back':
                    player?.seekTo(lastTime - SEEK_STEP_SECONDS);
                    break;
                case 'seek-forward':
                    player?.seekTo(lastTime + SEEK_STEP_SECONDS);
                    break;
                case 'next':
                    advanceSong('next', autoplay || isPlaying);
                    break;
                case 'previous':
                    advanceSong('previous', autoplay || isPlaying);
                    break;
                case 'toggle-mute':
                    player?.toggleMute();
                    break;
                case 'focus-search':
                    searchInput.focus();
                    searchInput.select();
                    break;
            }
        });
    }

    const adminLink = $('#admin-link') as HTMLAnchorElement;
    if (options.adminHref) {
        adminLink.href = options.adminHref;
        adminLink.hidden = false;
    }

    start();
}
