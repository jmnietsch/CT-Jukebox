import type { Song } from '../data/types';
import { effectiveVolume } from '../lib/gain';
import { clampToSegment, hasReachedEnd, isBeforeStart } from '../lib/segment';
import { embedNamespace } from './embedPlayer';
import { t } from '../../i18n/i18n';

export interface YouTubePlayer {
    cueVideoById(options: { videoId: string; startSeconds: number }): void;
    getCurrentTime(): number;
    getDuration(): number;
    getPlayerState(): number;
    loadVideoById(options: { videoId: string; startSeconds: number; endSeconds: number }): void;
    pauseVideo(): void;
    playVideo(): void;
    seekTo(seconds: number, allowSeekAhead: boolean): void;
    stopVideo(): void;
    mute(): void;
    unMute(): void;
    isMuted(): boolean;
    /** 0-100 */
    getVolume(): number;
    setVolume(volume: number): void;
    /** Not in the documented API, but supported by the embedded player. */
    unloadModule?(name: string): void;
    setOption?(module: string, option: string, value: unknown): void;
    destroy(): void;
}

export interface PlayerProgress {
    time: number;
    playing: boolean;
    muted: boolean;
    /** The listener's volume, 0-100 (before the song's loudness trim). */
    volume: number;
}

export interface YouTubePlayerEvent {
    data: number;
}

export interface YouTubeNamespace {
    Player: new (
        element: HTMLElement,
        options: {
            height: string;
            width: string;
            videoId: string;
            playerVars: Record<string, number | string>;
            events: {
                onReady: () => void;
                onStateChange: (event: YouTubePlayerEvent) => void;
                onError: (event: YouTubePlayerEvent) => void;
            };
        },
    ) => YouTubePlayer;
}

/**
 * The diagnostics page (src/diagnose/youtubeApi.ts) declares its own, smaller `window.YT` type. To avoid
 * conflicting global declarations, this module reads the globals through a typed view.
 */
interface YouTubeGlobals {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
}

export function youTubeGlobals(): YouTubeGlobals {
    return window as unknown as YouTubeGlobals;
}

const PLAYING = 1;
const ENDED = 0;
const CUED = 5;

let apiPromise: Promise<void> | null = null;

/**
 * Makes `window.YT.Player` available. Inside ChurchTools the CSP blocks YouTube's
 * iframe_api script, so by default the postMessage stand-in from embedPlayer.ts is used,
 * which needs no external script. `useOfficialApi` loads YouTube's script instead
 * (outside ChurchTools, or if their CSP ever allows it).
 */
export function loadYouTubeApi(useOfficialApi = false): Promise<void> {
    if (youTubeGlobals().YT?.Player) return Promise.resolve();
    if (!useOfficialApi) {
        youTubeGlobals().YT = embedNamespace;
        return Promise.resolve();
    }
    if (apiPromise) return apiPromise;

    apiPromise = new Promise((resolve, reject) => {
        youTubeGlobals().onYouTubeIframeAPIReady = resolve;
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        script.onerror = () => reject(new Error(t('Der YouTube-Player konnte nicht geladen werden.')));
        document.head.append(script);
    });
    return apiPromise;
}

export class YouTubeController {
    private player: YouTubePlayer | null = null;
    private activeSong: Song | null = null;
    private ready = false;
    /** True while the song is selected but not yet loaded/started. */
    private pendingAutoplay = false;
    private wantsAutoplay = false;
    private endedHandled = false;
    private lastDuration = 0;
    /** The listener's volume (0-100); the player gets this scaled by the song's trim. */
    private userVolume = 100;
    private readonly timer: number;
    private readonly container: HTMLElement;
    private readonly onEnded: () => void;
    private readonly onDuration: (duration: number) => void;
    private readonly onError: (message: string) => void;
    private readonly onProgress: (progress: PlayerProgress) => void;

    constructor(
        container: HTMLElement,
        onEnded: () => void,
        onDuration: (duration: number) => void,
        onError: (message: string) => void,
        onProgress: (progress: PlayerProgress) => void = () => undefined,
    ) {
        this.container = container;
        this.onEnded = onEnded;
        this.onDuration = onDuration;
        this.onError = onError;
        this.onProgress = onProgress;
        this.timer = window.setInterval(() => this.checkPlayback(), 250);
        void this.initialize();
    }

    /** Selects a song. It only starts playing if `autoplay` is set; otherwise it is cued. */
    setSong(song: Song | null, autoplay = false): void {
        if (this.activeSong?.youtubeVideoId !== song?.youtubeVideoId) {
            this.lastDuration = 0;
            this.onDuration(0);
        }
        this.activeSong = song;
        this.endedHandled = false;
        this.wantsAutoplay = autoplay;
        this.pendingAutoplay = Boolean(song?.youtubeVideoId && song.startSec !== null && song.endSec !== null);
        if (!this.ready) return;
        this.applyVolume();
        this.queueActiveSong();
    }

    get duration(): number {
        return this.lastDuration;
    }

    destroy(): void {
        window.clearInterval(this.timer);
    }

    private async initialize(): Promise<void> {
        try {
            await loadYouTubeApi();
            this.player = new (youTubeGlobals().YT!.Player)(this.container, {
                width: '100%',
                height: '100%',
                videoId: '',
                playerVars: {
                    origin: window.location.origin,
                    // YouTube's own controls are replaced by the app's song-scoped controls.
                    controls: 0,
                    disablekb: 1,
                    fs: 0,
                    cc_load_policy: 0,
                    iv_load_policy: 3,
                    modestbranding: 1,
                    playsinline: 1,
                    rel: 0,
                },
                events: {
                    onReady: () => {
                        this.ready = true;
                        this.disableCaptions();
                        // The player may remember the listener's last volume; nothing has been trimmed yet.
                        this.userVolume = this.player?.getVolume() ?? 100;
                        this.applyVolume();
                        this.queueActiveSong();
                    },
                    onStateChange: (event) => this.handleStateChange(event.data),
                    onError: (event) =>
                        this.onError(t('YouTube-Fehler {code}. Bitte Video-ID prüfen.', { code: event.data })),
                },
            });
        } catch (error) {
            this.onError(error instanceof Error ? error.message : t('Der YouTube-Player konnte nicht geladen werden.'));
        }
    }

    private queueActiveSong(): void {
        if (!this.player || !this.activeSong?.youtubeVideoId || this.activeSong.startSec === null) {
            this.pendingAutoplay = false;
            this.player?.stopVideo();
            return;
        }

        if (this.wantsAutoplay) {
            this.playActiveSong();
        } else {
            this.player.cueVideoById({
                videoId: this.activeSong.youtubeVideoId,
                startSeconds: this.activeSong.startSec,
            });
            this.pendingAutoplay = true;
        }
    }

    private playActiveSong(): void {
        const song = this.activeSong;
        if (!this.player || !song?.youtubeVideoId || song.startSec === null || song.endSec === null) return;
        this.player.loadVideoById({
            videoId: song.youtubeVideoId,
            startSeconds: song.startSec,
            endSeconds: song.endSec,
        });
        this.pendingAutoplay = false;
        this.endedHandled = false;
    }

    private handleStateChange(state: number): void {
        if (state === ENDED) this.handleEnded();
        if (state === CUED || state === PLAYING) this.updateDuration();
        // Captions may be re-enabled by the viewer's YouTube settings once a video
        // loads, so switch them off again whenever playback starts.
        if (state === PLAYING || state === CUED) this.disableCaptions();
    }

    private disableCaptions(): void {
        try {
            this.player?.setOption?.('captions', 'track', {});
            this.player?.unloadModule?.('captions');
            this.player?.unloadModule?.('cc');
        } catch {
            // Best effort only; the player rejects unknown modules silently or throws.
        }
    }

    play(): void {
        const song = this.activeSong;
        if (!this.player || !this.ready || !song) return;
        // A song without time marks is never played (the player was stopped when it was chosen);
        // playVideo() would resume whatever video was loaded before.
        if (song.startSec === null || song.endSec === null) return;
        if (this.pendingAutoplay || this.endedHandled) {
            // Not started yet, or the segment finished: (re)start at the song start.
            this.playActiveSong();
        } else {
            this.player.playVideo();
        }
    }

    pause(): void {
        this.player?.pauseVideo();
    }

    /** Seeks inside the current song only; positions outside are clamped. */
    seekTo(seconds: number): void {
        const song = this.activeSong;
        if (!this.player || !this.ready || song?.startSec == null || song.endSec == null) return;
        this.player.seekTo(clampToSegment(seconds, song.startSec, song.endSec - 0.5), true);
    }

    toggleMute(): void {
        if (!this.player) return;
        if (this.player.isMuted()) this.player.unMute();
        else this.player.mute();
    }

    /** Sets the volume (0-100). Raising it above 0 also lifts a mute, like YouTube's own slider. */
    setVolume(volume: number): void {
        if (!this.player || !this.ready) return;
        this.userVolume = Math.min(100, Math.max(0, Math.round(volume)));
        this.applyVolume();
        if (this.userVolume > 0 && this.player.isMuted()) this.player.unMute();
    }

    /** Pushes the listener's volume, scaled by the active song's loudness trim, to the player. */
    private applyVolume(): void {
        this.player?.setVolume(effectiveVolume(this.userVolume, this.activeSong?.gainDb ?? 0));
    }

    private checkPlayback(): void {
        if (!this.player || !this.ready) return;
        this.updateDuration();
        const song = this.activeSong;
        const state = this.player.getPlayerState();
        const time = this.player.getCurrentTime();
        const hasSegment = song?.startSec != null && song.endSec != null;

        if (hasSegment && state === PLAYING && !this.endedHandled) {
            if (hasReachedEnd(time, song.endSec!)) {
                // endSeconds is ignored after a seek, so the end is enforced here.
                this.player.pauseVideo();
                this.handleEnded();
            } else if (isBeforeStart(time, song.startSec!)) {
                this.player.seekTo(song.startSec!, true);
            }
        }

        this.onProgress({
            time,
            playing: state === PLAYING,
            muted: this.player.isMuted(),
            volume: this.userVolume,
        });
    }

    private updateDuration(): void {
        const duration = this.player?.getDuration() ?? 0;
        if (duration > 0 && duration !== this.lastDuration) {
            this.lastDuration = duration;
            this.onDuration(duration);
        }
    }

    private handleEnded(): void {
        if (this.endedHandled) return;
        this.endedHandled = true;
        this.onEnded();
    }
}
