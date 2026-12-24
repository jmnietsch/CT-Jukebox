import type { YouTubeNamespace, YouTubePlayer, YouTubePlayerEvent } from './youtube';
import { t } from '../../i18n/i18n';

/*
 * A stand-in for YouTube's IFrame API (YT.Player) that needs no script from youtube.com.
 *
 * ChurchTools' CSP only allows scripts from 'self' (and Stripe), so
 * https://www.youtube.com/iframe_api is blocked inside the extension. Frames are allowed
 * (child-src *), and the IFrame API is itself only a wrapper around postMessage to an
 * embed iframe with enablejsapi=1. This class speaks that protocol directly: it sends
 * {event: "listening"} until the player answers, then commands as
 * {event: "command", func, args}, and keeps the state from the player's "infoDelivery"
 * messages so the getters answer synchronously, like the real API.
 */

const ORIGIN = 'https://www.youtube.com';

type Options = ConstructorParameters<YouTubeNamespace['Player']>[1];

interface PlayerInfo {
    currentTime?: number;
    duration?: number;
    playerState?: number;
    volume?: number;
    muted?: boolean;
}

let nextId = 1;

export function embedUrl(videoId: string, playerVars: Record<string, number | string>, widgetId: number): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(playerVars)) params.set(key, String(value));
    params.set('enablejsapi', '1');
    params.set('widgetid', String(widgetId));
    return `${ORIGIN}/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}

/** Reads a message from the embed; null for anything that isn't for this player. */
export function parsePlayerMessage(data: unknown, id: number): { event: string; info?: unknown } | null {
    let message: unknown = data;
    if (typeof data === 'string') {
        try {
            message = JSON.parse(data);
        } catch {
            return null;
        }
    }
    if (!message || typeof message !== 'object') return null;
    const record = message as { event?: unknown; id?: unknown; info?: unknown };
    if (typeof record.event !== 'string') return null;
    if (record.id !== undefined && Number(record.id) !== id) return null;
    return { event: record.event, info: record.info };
}

export class EmbedPlayer implements YouTubePlayer {
    private readonly id = nextId++;
    private readonly iframe: HTMLIFrameElement;
    private readonly options: Options;
    private readonly info: Required<PlayerInfo> = {
        currentTime: 0,
        duration: 0,
        playerState: -1,
        volume: 100,
        muted: false,
    };
    private connected = false;
    private ready = false;
    private handshake: number | undefined;
    private readonly onMessage = (event: MessageEvent) => this.receive(event);

    constructor(element: HTMLElement, options: Options) {
        this.options = options;
        this.iframe = document.createElement('iframe');
        this.iframe.id = element.id;
        this.iframe.className = element.className;
        this.iframe.width = options.width;
        this.iframe.height = options.height;
        this.iframe.title = t('YouTube-Videoplayer');
        this.iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
        this.iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        this.iframe.src = embedUrl(options.videoId, options.playerVars, this.id);
        window.addEventListener('message', this.onMessage);
        this.iframe.addEventListener('load', () => this.startHandshake());
        element.replaceWith(this.iframe);
    }

    private post(message: Record<string, unknown>): void {
        this.iframe.contentWindow?.postMessage(JSON.stringify({ ...message, id: this.id, channel: 'widget' }), ORIGIN);
    }

    private command(func: string, args: unknown[] = []): void {
        this.post({ event: 'command', func, args });
    }

    private startHandshake(): void {
        window.clearInterval(this.handshake);
        this.connected = false;
        this.post({ event: 'listening' });
        // The embed may not be listening yet; repeat until it answers, as the IFrame API does.
        this.handshake = window.setInterval(() => {
            if (this.connected) window.clearInterval(this.handshake);
            else this.post({ event: 'listening' });
        }, 250);
    }

    private receive(event: MessageEvent): void {
        if (event.source !== this.iframe.contentWindow) return;
        if (event.origin !== ORIGIN && event.origin !== 'https://www.youtube-nocookie.com') return;
        const message = parsePlayerMessage(event.data, this.id);
        if (!message) return;
        this.connected = true;

        switch (message.event) {
            case 'onReady':
                if (!this.ready) {
                    this.ready = true;
                    this.command('addEventListener', ['onStateChange']);
                    this.command('addEventListener', ['onError']);
                    this.options.events.onReady();
                }
                break;
            case 'initialDelivery':
            case 'infoDelivery':
                this.update(message.info as PlayerInfo | undefined);
                break;
            case 'onStateChange': {
                const state = Number(message.info);
                this.info.playerState = state;
                this.options.events.onStateChange({ data: state } satisfies YouTubePlayerEvent);
                break;
            }
            case 'onError':
                this.options.events.onError({ data: Number(message.info) });
                break;
        }
    }

    private update(info: PlayerInfo | undefined): void {
        if (!info || typeof info !== 'object') return;
        for (const key of ['currentTime', 'duration', 'volume'] as const) {
            if (typeof info[key] === 'number' && Number.isFinite(info[key])) this.info[key] = info[key]!;
        }
        if (typeof info.muted === 'boolean') this.info.muted = info.muted;
        if (typeof info.playerState === 'number' && info.playerState !== this.info.playerState) {
            // State changes also arrive as onStateChange; only track them here.
            this.info.playerState = info.playerState;
        }
    }

    cueVideoById(options: { videoId: string; startSeconds: number }): void {
        this.info.currentTime = options.startSeconds;
        this.command('cueVideoById', [options]);
    }

    loadVideoById(options: { videoId: string; startSeconds: number; endSeconds: number }): void {
        this.info.currentTime = options.startSeconds;
        this.command('loadVideoById', [options]);
    }

    getCurrentTime(): number {
        return this.info.currentTime;
    }

    getDuration(): number {
        return this.info.duration;
    }

    getPlayerState(): number {
        return this.info.playerState;
    }

    pauseVideo(): void {
        this.command('pauseVideo');
    }

    playVideo(): void {
        this.command('playVideo');
    }

    seekTo(seconds: number, allowSeekAhead: boolean): void {
        this.info.currentTime = seconds;
        this.command('seekTo', [seconds, allowSeekAhead]);
    }

    stopVideo(): void {
        this.command('stopVideo');
    }

    mute(): void {
        this.info.muted = true;
        this.command('mute');
    }

    unMute(): void {
        this.info.muted = false;
        this.command('unMute');
    }

    isMuted(): boolean {
        return this.info.muted;
    }

    getVolume(): number {
        return this.info.volume;
    }

    setVolume(volume: number): void {
        this.info.volume = volume;
        this.command('setVolume', [volume]);
    }

    unloadModule(name: string): void {
        this.command('unloadModule', [name]);
    }

    setOption(module: string, option: string, value: unknown): void {
        this.command('setOption', [module, option, value]);
    }

    destroy(): void {
        window.clearInterval(this.handshake);
        window.removeEventListener('message', this.onMessage);
        this.iframe.remove();
    }
}

export const embedNamespace: YouTubeNamespace = { Player: EmbedPlayer };
