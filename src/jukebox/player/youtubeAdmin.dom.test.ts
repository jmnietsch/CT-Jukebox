// @vitest-environment jsdom
/*
 * YouTubeAdminPlayer is the admin's player in the timing editor: cue a recording at a
 * position, preview a song's loudness trim, seek in steps. It runs on the real EmbedPlayer;
 * the embed is simulated (spy on the iframe's postMessage, MessageEvents from
 * https://www.youtube.com with the iframe as source). Nothing is loaded from the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { YouTubeAdminPlayer } from './youtubeAdmin';

interface Harness {
    admin: YouTubeAdminPlayer;
    iframe: HTMLIFrameElement;
    onReady: ReturnType<typeof vi.fn>;
    onError: ReturnType<typeof vi.fn>;
    commands(func?: string): unknown[][];
    fromPlayer(event: string, info?: unknown): void;
}

async function setup(): Promise<Harness> {
    const container = document.createElement('div');
    document.body.append(container);
    const onReady = vi.fn();
    const onError = vi.fn();
    const admin = new YouTubeAdminPlayer(container, onReady, onError);
    await vi.advanceTimersByTimeAsync(0);
    const iframe = document.querySelector('iframe')!;
    const widgetId = Number(new URL(iframe.src).searchParams.get('widgetid'));
    const sent: Array<Record<string, unknown>> = [];
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(((message: unknown) => {
        sent.push(JSON.parse(String(message)) as Record<string, unknown>);
    }) as Window['postMessage']);
    return {
        admin,
        iframe,
        onReady,
        onError,
        commands(func) {
            return sent
                .filter((message) => message.event === 'command' && (func === undefined || message.func === func))
                .map((message) => message.args as unknown[]);
        },
        fromPlayer(event, info) {
            window.dispatchEvent(
                new MessageEvent('message', {
                    data: JSON.stringify({ event, id: widgetId, info }),
                    origin: 'https://www.youtube.com',
                    source: iframe.contentWindow,
                }),
            );
        },
    };
}

let h: Harness;

beforeEach(async () => {
    vi.useFakeTimers();
    h = await setup();
});

afterEach(() => {
    h.admin.destroy();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('YouTubeAdminPlayer', () => {
    /**
     * Claim: The admin player shows YouTube's own controls (unlike the listener player).
     * Checks: the iframe src has controls=1 and enablejsapi=1.
     */
    it('shows YouTube controls for the admin', () => {
        const params = new URL(h.iframe.src).searchParams;
        expect(params.get('controls')).toBe('1');
        expect(params.get('enablejsapi')).toBe('1');
    });

    /**
     * Claim: A video and gain chosen before the player is ready are applied once it is ready: the video is cued at the chosen second and the trimmed volume set, then the page is told it is ready.
     * Checks: no command before onReady; after onReady: setVolume(50) for gain -6 dB, cueVideoById({videoId:"rec1", startSeconds:95}), and onReady called once.
     */
    it('applies video and gain chosen before ready', () => {
        h.admin.setVideo('rec1', 95);
        h.admin.setGain(-6);
        expect(h.commands()).toHaveLength(0);
        h.fromPlayer('onReady');
        expect(h.commands('setVolume')).toEqual([[50]]);
        expect(h.commands('cueVideoById')).toEqual([[{ videoId: 'rec1', startSeconds: 95 }]]);
        expect(h.onReady).toHaveBeenCalledTimes(1);
    });

    /**
     * Claim: Cueing a video never uses a negative start second, and clearing the video stops the player.
     * Checks: after ready, setVideo("rec2", -10) cues at startSeconds 0; setVideo("") sends one more stopVideo and no further cue.
     */
    it('cues at 0 for negative starts and stops for an empty video', () => {
        h.fromPlayer('onReady');
        h.admin.setVideo('rec2', -10);
        expect(h.commands('cueVideoById').at(-1)).toEqual([{ videoId: 'rec2', startSeconds: 0 }]);
        const cues = h.commands('cueVideoById').length;
        const stops = h.commands('stopVideo').length;
        h.admin.setVideo('');
        expect(h.commands('stopVideo')).toHaveLength(stops + 1);
        expect(h.commands('cueVideoById')).toHaveLength(cues);
    });

    /**
     * Claim: Previewing a loudness trim only makes the player quieter, never louder than full volume.
     * Checks: after ready, setGain(-6) sends setVolume(50), setGain(+6) sends setVolume(100), setGain(0) sends setVolume(100).
     */
    it('previews the trim as a lower volume only', () => {
        h.fromPlayer('onReady');
        h.admin.setGain(-6);
        h.admin.setGain(6);
        h.admin.setGain(0);
        expect(h.commands('setVolume').slice(-3)).toEqual([[50], [100], [100]]);
    });

    /**
     * Claim: Play and pause are sent to the embed.
     * Checks: play() sends playVideo, pause() sends pauseVideo.
     */
    it('sends play and pause', () => {
        h.admin.play();
        h.admin.pause();
        expect(h.commands('playVideo')).toHaveLength(1);
        expect(h.commands('pauseVideo')).toHaveLength(1);
    });

    /**
     * Claim: Seeking in steps stays within the video: not before 0, not past its duration.
     * Checks: with the embed reporting duration 600 and position 100: seekBy(-150) sends seekTo(0,true), seekBy(30) from the (optimistic) 0 sends seekTo(30,true), seekTo(9999) sends seekTo(600,true).
     */
    it('clamps step seeks to the video', () => {
        h.fromPlayer('onReady');
        h.fromPlayer('infoDelivery', { duration: 600, currentTime: 100 });
        h.admin.seekBy(-150);
        h.admin.seekBy(30);
        h.admin.seekTo(9999);
        expect(h.commands('seekTo')).toEqual([
            [0, true],
            [30, true],
            [600, true],
        ]);
    });

    /**
     * Claim: Before the player is ready, position and playing state answer "unknown"/"not playing" and seeks are ignored.
     * Checks: before onReady currentTime() is null, isPlaying() is false, seekTo/seekBy send no seekTo command.
     */
    it('answers safely before ready', () => {
        expect(h.admin.currentTime()).toBeNull();
        expect(h.admin.isPlaying()).toBe(false);
        h.admin.seekTo(10);
        h.admin.seekBy(10);
        expect(h.commands('seekTo')).toHaveLength(0);
    });

    /**
     * Claim: The admin sees the position and whether the recording plays (buffering counts as playing), as the embed reports them.
     * Checks: after infoDelivery currentTime 42.5 currentTime() is 42.5 and duration() 600; isPlaying() is true for states 1 and 3, false for 2.
     */
    it('reports position and playing state from the embed', () => {
        h.fromPlayer('onReady');
        h.fromPlayer('infoDelivery', { currentTime: 42.5, duration: 600 });
        expect(h.admin.currentTime()).toBe(42.5);
        expect(h.admin.duration()).toBe(600);
        h.fromPlayer('onStateChange', 1);
        expect(h.admin.isPlaying()).toBe(true);
        h.fromPlayer('onStateChange', 3);
        expect(h.admin.isPlaying()).toBe(true);
        h.fromPlayer('onStateChange', 2);
        expect(h.admin.isPlaying()).toBe(false);
    });

    /**
     * Claim: Player errors (e.g. video not embeddable) are shown with the code and a hint to check the video id and embeddability.
     * Checks: an onError message with info 150 calls onError with a message containing "YouTube-Fehler 150" and "Einbettbarkeit".
     */
    it('reports errors with a hint', () => {
        h.fromPlayer('onError', 150);
        expect(h.onError).toHaveBeenCalledWith(expect.stringContaining('YouTube-Fehler 150'));
        expect(h.onError).toHaveBeenCalledWith(expect.stringContaining('Einbettbarkeit'));
    });

    /**
     * Claim: Destroying the admin player removes the iframe and makes later calls harmless.
     * Checks: after destroy the iframe is not in the document, currentTime() is null, duration() is 0, and play() does not throw.
     */
    it('removes the iframe on destroy', () => {
        h.fromPlayer('onReady');
        h.admin.destroy();
        expect(document.contains(h.iframe)).toBe(false);
        expect(h.admin.currentTime()).toBeNull();
        expect(h.admin.duration()).toBe(0);
        expect(() => h.admin.play()).not.toThrow();
    });
});
