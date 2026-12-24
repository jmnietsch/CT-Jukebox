import { effectiveVolume } from '../lib/gain';
import { loadYouTubeApi, youTubeGlobals, type YouTubePlayer } from './youtube';
import { t } from '../../i18n/i18n';

export class YouTubeAdminPlayer {
    private player: YouTubePlayer | null = null;
    private ready = false;
    private selectedVideoId = '';
    private selectedStartSeconds = 0;
    private gainDb = 0;
    private readonly container: HTMLElement;
    private readonly onReady: () => void;
    private readonly onError: (message: string) => void;

    constructor(container: HTMLElement, onReady: () => void, onError: (message: string) => void) {
        this.container = container;
        this.onReady = onReady;
        this.onError = onError;
        void this.initialize();
    }

    setVideo(videoId: string, startSeconds = 0): void {
        this.selectedVideoId = videoId;
        this.selectedStartSeconds = Math.max(0, startSeconds);
        if (!this.ready || !this.player) return;
        if (!videoId) {
            this.player.stopVideo();
            return;
        }
        this.player.cueVideoById({
            videoId,
            startSeconds: this.selectedStartSeconds,
        });
    }

    /** Previews a song's loudness trim by lowering the player's volume accordingly. */
    setGain(gainDb: number): void {
        this.gainDb = gainDb;
        if (!this.ready || !this.player) return;
        this.player.setVolume(effectiveVolume(100, gainDb));
    }

    play(): void {
        this.player?.playVideo();
    }

    pause(): void {
        this.player?.pauseVideo();
    }

    currentTime(): number | null {
        if (!this.ready || !this.player) return null;
        return this.player.getCurrentTime();
    }

    /** True while playing or buffering towards playback. */
    isPlaying(): boolean {
        if (!this.ready || !this.player) return false;
        const state = this.player.getPlayerState();
        return state === 1 || state === 3;
    }

    duration(): number {
        return this.player?.getDuration() ?? 0;
    }

    seekBy(offsetSec: number): void {
        if (!this.player || !this.ready) return;
        const duration = this.player.getDuration();
        const target = Math.max(
            0,
            Math.min(duration || Number.POSITIVE_INFINITY, this.player.getCurrentTime() + offsetSec),
        );
        this.seekTo(target);
    }

    seekTo(seconds: number): void {
        if (!this.player || !this.ready) return;
        const duration = this.player.getDuration();
        const target = Math.max(0, Math.min(duration || Number.POSITIVE_INFINITY, seconds));
        this.player.seekTo(target, true);
    }

    destroy(): void {
        this.player?.destroy();
        this.player = null;
        this.ready = false;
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
                    controls: 1,
                    playsinline: 1,
                    rel: 0,
                },
                events: {
                    onReady: () => {
                        this.ready = true;
                        this.setGain(this.gainDb);
                        this.setVideo(this.selectedVideoId, this.selectedStartSeconds);
                        this.onReady();
                    },
                    onStateChange: () => undefined,
                    onError: (event) => {
                        this.onError(
                            t('YouTube-Fehler {code}. Bitte Video-ID und Einbettbarkeit prüfen.', { code: event.data }),
                        );
                    },
                },
            });
        } catch (error) {
            this.onError(error instanceof Error ? error.message : t('Der YouTube-Player konnte nicht geladen werden.'));
        }
    }
}
