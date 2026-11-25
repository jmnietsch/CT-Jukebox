/**
 * Loads the YouTube IFrame API.
 * Adapted from Youtube_Jukebox/src/player/youtube.ts (loadYouTubeApi): added a timeout so a
 * silently blocked script is reported instead of hanging, and minimal typings for the spike.
 */

export interface YTPlayer {
    loadVideoById(options: { videoId: string; startSeconds: number; endSeconds: number }): void;
    getCurrentTime(): number;
    getPlayerState(): number;
    pauseVideo(): void;
    mute(): void;
    unMute(): void;
    destroy(): void;
}

export interface YTEvent {
    data: number;
}

interface YTNamespace {
    Player: new (
        element: HTMLElement,
        options: {
            width: string;
            height: string;
            host?: string;
            playerVars: Record<string, string | number>;
            events: {
                onReady: () => void;
                onStateChange: (e: YTEvent) => void;
                onError: (e: YTEvent) => void;
            };
        },
    ) => YTPlayer;
}

declare global {
    interface Window {
        YT?: YTNamespace;
        onYouTubeIframeAPIReady?: () => void;
    }
}

export const IFRAME_API_URL = 'https://www.youtube.com/iframe_api';

let apiPromise: Promise<YTNamespace> | null = null;

export function loadYouTubeApi(timeoutMs = 15000): Promise<YTNamespace> {
    if (window.YT?.Player) return Promise.resolve(window.YT);
    if (apiPromise) return apiPromise;
    apiPromise = new Promise((resolve, reject) => {
        const timer = window.setTimeout(
            () => reject(new Error(`iframe_api nach ${timeoutMs / 1000} s nicht bereit (blockiert oder offline?)`)),
            timeoutMs,
        );
        window.onYouTubeIframeAPIReady = () => {
            window.clearTimeout(timer);
            resolve(window.YT!);
        };
        const script = document.createElement('script');
        script.src = IFRAME_API_URL;
        script.async = true;
        script.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error('iframe_api konnte nicht geladen werden (script onerror, oft CSP script-src).'));
        };
        document.head.append(script);
    });
    return apiPromise;
}
