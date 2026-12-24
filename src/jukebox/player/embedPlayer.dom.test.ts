// @vitest-environment jsdom
/*
 * EmbedPlayer talks to YouTube's embed iframe via postMessage (ChurchTools' CSP blocks the
 * official iframe_api script). These tests never load anything from the network: the
 * iframe's contentWindow.postMessage is spied on to see the commands we send, and the
 * player's answers are simulated by dispatching MessageEvents on window with the origin and
 * source the real embed would use.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbedPlayer } from './embedPlayer';

const YT_ORIGIN = 'https://www.youtube.com';

interface Harness {
    player: EmbedPlayer;
    iframe: HTMLIFrameElement;
    widgetId: number;
    /** Parsed messages posted to the iframe, with their target origin. */
    sent: Array<{ message: Record<string, unknown>; targetOrigin: string }>;
    events: {
        onReady: ReturnType<typeof vi.fn>;
        onStateChange: ReturnType<typeof vi.fn>;
        onError: ReturnType<typeof vi.fn>;
    };
    /** Simulates a message from the embed (or, with overrides, from somewhere else). */
    fromPlayer(data: unknown, overrides?: { origin?: string; source?: Window | null }): void;
    commands(): Array<{ func: unknown; args: unknown }>;
}

function setup(): Harness {
    const host = document.createElement('div');
    host.id = 'yt-host';
    host.className = 'player-frame';
    document.body.append(host);
    const events = { onReady: vi.fn(), onStateChange: vi.fn(), onError: vi.fn() };
    const player = new EmbedPlayer(host, {
        width: '100%',
        height: '100%',
        videoId: 'abcDEF12345',
        playerVars: { controls: 0, origin: 'https://x.church.tools' },
        events,
    });
    const iframe = document.querySelector('iframe')!;
    const widgetId = Number(new URL(iframe.src).searchParams.get('widgetid'));
    const sent: Harness['sent'] = [];
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(((message: unknown, targetOrigin: unknown) => {
        sent.push({
            message: JSON.parse(String(message)) as Record<string, unknown>,
            targetOrigin: String(targetOrigin),
        });
    }) as Window['postMessage']);
    return {
        player,
        iframe,
        widgetId,
        sent,
        events,
        fromPlayer(data, overrides = {}) {
            window.dispatchEvent(
                new MessageEvent('message', {
                    data,
                    origin: overrides.origin ?? YT_ORIGIN,
                    source: overrides.source === undefined ? iframe.contentWindow : overrides.source,
                }),
            );
        },
        commands() {
            return sent
                .filter(({ message }) => message.event === 'command')
                .map(({ message }) => ({ func: message.func, args: message.args }));
        },
    };
}

let h: Harness;
/** Spy on window.addEventListener (calls through), installed before the player is created. */
let addListenerSpy: { mock: { calls: unknown[][] } };

beforeEach(() => {
    vi.useFakeTimers();
    addListenerSpy = vi.spyOn(window, 'addEventListener');
    h = setup();
});

afterEach(() => {
    h.player.destroy();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('EmbedPlayer: the iframe', () => {
    /**
     * Claim: The player replaces the placeholder element with a YouTube embed iframe that has the JS API switched on, keeping the placeholder's id and class.
     * Checks: the placeholder is gone, the iframe has id "yt-host" and class "player-frame", and its src is youtube.com/embed/<id> with enablejsapi=1, controls=0 from the given player vars, and a positive integer widgetid.
     */
    it('replaces the placeholder with a JS-API embed iframe', () => {
        expect(document.querySelectorAll('div#yt-host')).toHaveLength(0);
        expect(h.iframe.id).toBe('yt-host');
        expect(h.iframe.className).toBe('player-frame');
        const url = new URL(h.iframe.src);
        expect(url.origin + url.pathname).toBe('https://www.youtube.com/embed/abcDEF12345');
        expect(url.searchParams.get('enablejsapi')).toBe('1');
        expect(url.searchParams.get('controls')).toBe('0');
        expect(Number.isInteger(h.widgetId) && h.widgetId > 0).toBe(true);
    });
});

describe('EmbedPlayer: handshake', () => {
    /**
     * Claim: Once the iframe has loaded, the player announces itself with "listening" and repeats it every 250 ms until the embed answers, then stops.
     * Checks: nothing is posted before load; right after load exactly one {event:"listening", id:<widget id>, channel:"widget"} to https://www.youtube.com; after 500 ms there are 3 "listening" messages; after an answer from the embed, advancing 1 s posts nothing more.
     */
    it('repeats "listening" until the embed answers, then stops', () => {
        expect(h.sent).toHaveLength(0);
        h.iframe.dispatchEvent(new Event('load'));
        expect(h.sent).toEqual([
            { message: { event: 'listening', id: h.widgetId, channel: 'widget' }, targetOrigin: YT_ORIGIN },
        ]);
        vi.advanceTimersByTime(250);
        vi.advanceTimersByTime(250);
        expect(h.sent.filter(({ message }) => message.event === 'listening')).toHaveLength(3);

        h.fromPlayer(JSON.stringify({ event: 'infoDelivery', id: h.widgetId, info: { currentTime: 1 } }));
        const count = h.sent.length;
        vi.advanceTimersByTime(1000);
        expect(h.sent.length).toBe(count);
    });
});

describe('EmbedPlayer: ready and commands', () => {
    /**
     * Claim: When the embed reports onReady, the player subscribes to state changes and errors and calls onReady exactly once, even if onReady arrives twice.
     * Checks: commands posted are addEventListener("onStateChange") and addEventListener("onError") once each; the onReady callback was called once after two onReady messages.
     */
    it('subscribes to events and reports ready once', () => {
        h.fromPlayer(JSON.stringify({ event: 'onReady', id: h.widgetId }));
        h.fromPlayer(JSON.stringify({ event: 'onReady', id: h.widgetId }));
        expect(h.events.onReady).toHaveBeenCalledTimes(1);
        expect(h.commands()).toEqual([
            { func: 'addEventListener', args: ['onStateChange'] },
            { func: 'addEventListener', args: ['onError'] },
        ]);
    });

    /**
     * Claim: Play, pause, seek, load, cue, stop, volume and mute calls are sent to the embed in YouTube's postMessage command format.
     * Checks: each call posts {event:"command", func, args, id:<widget id>, channel:"widget"} to https://www.youtube.com with the exact func name and argument array listed.
     */
    it('sends player calls as postMessage commands in the YouTube format', () => {
        h.player.playVideo();
        h.player.pauseVideo();
        h.player.seekTo(42.5, true);
        h.player.loadVideoById({ videoId: 'v1', startSeconds: 30, endSeconds: 200 });
        h.player.cueVideoById({ videoId: 'v2', startSeconds: 12 });
        h.player.stopVideo();
        h.player.setVolume(35);
        h.player.mute();
        h.player.unMute();
        expect(h.commands()).toEqual([
            { func: 'playVideo', args: [] },
            { func: 'pauseVideo', args: [] },
            { func: 'seekTo', args: [42.5, true] },
            { func: 'loadVideoById', args: [{ videoId: 'v1', startSeconds: 30, endSeconds: 200 }] },
            { func: 'cueVideoById', args: [{ videoId: 'v2', startSeconds: 12 }] },
            { func: 'stopVideo', args: [] },
            { func: 'setVolume', args: [35] },
            { func: 'mute', args: [] },
            { func: 'unMute', args: [] },
        ]);
        for (const { message, targetOrigin } of h.sent) {
            expect(targetOrigin).toBe(YT_ORIGIN);
            expect(message).toMatchObject({ event: 'command', id: h.widgetId, channel: 'widget' });
        }
    });

    /**
     * Claim: Calls that change position, volume or mute are reflected by the getters immediately, before the embed confirms them.
     * Checks: getCurrentTime after loadVideoById/cueVideoById/seekTo equals the start/seek second; getVolume after setVolume(35) is 35; isMuted toggles with mute/unMute.
     */
    it('answers getters optimistically after local calls', () => {
        h.player.loadVideoById({ videoId: 'v1', startSeconds: 30, endSeconds: 200 });
        expect(h.player.getCurrentTime()).toBe(30);
        h.player.cueVideoById({ videoId: 'v1', startSeconds: 12 });
        expect(h.player.getCurrentTime()).toBe(12);
        h.player.seekTo(99, true);
        expect(h.player.getCurrentTime()).toBe(99);
        h.player.setVolume(35);
        expect(h.player.getVolume()).toBe(35);
        h.player.mute();
        expect(h.player.isMuted()).toBe(true);
        h.player.unMute();
        expect(h.player.isMuted()).toBe(false);
    });
});

describe('EmbedPlayer: state from the embed', () => {
    /**
     * Claim: Position, duration, volume, mute and state reported by the embed (infoDelivery/initialDelivery) are what the getters return; invalid values are ignored.
     * Checks: after initialDelivery and infoDelivery the getters return the delivered numbers/boolean; a later delivery with NaN currentTime and a string duration leaves the previous values.
     */
    it('keeps the state the embed delivers and ignores invalid values', () => {
        expect(h.player.getPlayerState()).toBe(-1);
        h.fromPlayer(JSON.stringify({ event: 'initialDelivery', id: h.widgetId, info: { duration: 300, volume: 80 } }));
        h.fromPlayer(
            JSON.stringify({
                event: 'infoDelivery',
                id: h.widgetId,
                info: { currentTime: 61.2, muted: true, playerState: 1 },
            }),
        );
        expect(h.player.getDuration()).toBe(300);
        expect(h.player.getVolume()).toBe(80);
        expect(h.player.getCurrentTime()).toBe(61.2);
        expect(h.player.isMuted()).toBe(true);
        expect(h.player.getPlayerState()).toBe(1);

        // JSON.stringify turns NaN into null; send an object to keep NaN.
        h.fromPlayer({ event: 'infoDelivery', id: h.widgetId, info: { currentTime: Number.NaN, duration: 'x' } });
        expect(h.player.getCurrentTime()).toBe(61.2);
        expect(h.player.getDuration()).toBe(300);
    });

    /**
     * Claim: State changes from the embed (playing, paused, ended) reach the app's onStateChange handler and the state getter.
     * Checks: onStateChange messages with info 1, 2, 0 call the handler with {data:1}, {data:2}, {data:0} in order, and getPlayerState returns 0 at the end.
     */
    it('forwards playing, paused and ended state changes', () => {
        for (const state of [1, 2, 0]) {
            h.fromPlayer(JSON.stringify({ event: 'onStateChange', id: h.widgetId, info: state }));
        }
        expect(h.events.onStateChange.mock.calls).toEqual([[{ data: 1 }], [{ data: 2 }], [{ data: 0 }]]);
        expect(h.player.getPlayerState()).toBe(0);
    });

    /**
     * Claim: Player errors (e.g. video not embeddable) reach the app's onError handler with YouTube's error code.
     * Checks: an onError message with info 150 calls the handler with {data:150}.
     */
    it('forwards player errors with the error code', () => {
        h.fromPlayer(JSON.stringify({ event: 'onError', id: h.widgetId, info: 150 }));
        expect(h.events.onError).toHaveBeenCalledWith({ data: 150 });
    });

    /**
     * Claim: The youtube-nocookie.com embed origin is accepted like youtube.com.
     * Checks: an onStateChange message with origin https://www.youtube-nocookie.com calls the handler with {data:1}.
     */
    it('accepts messages from youtube-nocookie.com', () => {
        h.fromPlayer(JSON.stringify({ event: 'onStateChange', id: h.widgetId, info: 1 }), {
            origin: 'https://www.youtube-nocookie.com',
        });
        expect(h.events.onStateChange).toHaveBeenCalledWith({ data: 1 });
    });
});

describe('EmbedPlayer: messages that are not for this player', () => {
    /**
     * Claim: Messages from another origin, from another window than our iframe, or addressed to another player widget are ignored.
     * Checks: onReady/onStateChange/onError messages sent with origin https://evil.example, with source = window (not the iframe), or with id = widgetId+1 call none of the handlers and leave the state getter at -1 and currentTime at 0.
     */
    it('ignores foreign origins, other windows and other widgets', () => {
        const messages = [
            { event: 'onReady', id: h.widgetId },
            { event: 'onStateChange', id: h.widgetId, info: 1 },
            { event: 'onError', id: h.widgetId, info: 2 },
            { event: 'infoDelivery', id: h.widgetId, info: { currentTime: 50 } },
        ];
        for (const message of messages) {
            h.fromPlayer(JSON.stringify(message), { origin: 'https://evil.example' });
            h.fromPlayer(JSON.stringify(message), { source: window });
            h.fromPlayer(JSON.stringify({ ...message, id: h.widgetId + 1 }));
        }
        expect(h.events.onReady).not.toHaveBeenCalled();
        expect(h.events.onStateChange).not.toHaveBeenCalled();
        expect(h.events.onError).not.toHaveBeenCalled();
        expect(h.player.getPlayerState()).toBe(-1);
        expect(h.player.getCurrentTime()).toBe(0);
    });

    /**
     * Claim: A second player on the page does not react to the first player's messages, even from the same embed origin.
     * Checks: with two EmbedPlayers, an onStateChange from player A's iframe reaches only A's handler; B's handler is not called and B's state stays -1.
     */
    it('keeps two players on the page apart', () => {
        const host = document.createElement('div');
        document.body.append(host);
        const other = { onReady: vi.fn(), onStateChange: vi.fn(), onError: vi.fn() };
        const second = new EmbedPlayer(host, { width: '1', height: '1', videoId: 'x', playerVars: {}, events: other });
        h.fromPlayer(JSON.stringify({ event: 'onStateChange', id: h.widgetId, info: 1 }));
        expect(h.events.onStateChange).toHaveBeenCalledWith({ data: 1 });
        expect(other.onStateChange).not.toHaveBeenCalled();
        expect(second.getPlayerState()).toBe(-1);
        second.destroy();
    });

    /**
     * Claim: Junk messages (not JSON, no event name) are ignored without errors and do not count as the embed answering.
     * Checks: dispatching "not json" and {type:"webpackOk"} after load raises no uncaught listener error (no window "error" event, no console.error) and calls none of onReady/onStateChange/onError; "listening" is still repeated 250 ms later.
     */
    it('ignores junk messages and keeps the handshake going', () => {
        // jsdom never rethrows listener exceptions from dispatchEvent; it reports them as a
        // window "error" event and via console.error, so those are what we watch.
        const uncaught = vi.fn();
        window.addEventListener('error', uncaught);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        h.iframe.dispatchEvent(new Event('load'));
        h.fromPlayer('not json');
        h.fromPlayer({ type: 'webpackOk' });
        window.removeEventListener('error', uncaught);
        expect(uncaught).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        expect(h.events.onReady).not.toHaveBeenCalled();
        expect(h.events.onStateChange).not.toHaveBeenCalled();
        expect(h.events.onError).not.toHaveBeenCalled();
        const before = h.sent.length;
        vi.advanceTimersByTime(250);
        expect(h.sent.length).toBe(before + 1);
        expect(h.sent.at(-1)!.message.event).toBe('listening');
    });
});

describe('EmbedPlayer: destroy', () => {
    /**
     * Claim: Destroying the player removes the iframe, stops the handshake timer and unsubscribes its window "message" listener.
     * Checks: after destroy the iframe is not in the document; no fake timer is left pending (vi.getTimerCount() is 0) and advancing 1 s posts nothing; window.removeEventListener was called with "message" and the very handler the player registered with window.addEventListener; an onStateChange message from the old iframe's window does not call the handler.
     */
    it('removes the iframe and stops listening', () => {
        const added = addListenerSpy.mock.calls.filter(([type]) => type === 'message');
        expect(added).toHaveLength(1);
        const handler = added[0][1];
        const removeSpy = vi.spyOn(window, 'removeEventListener');
        h.iframe.dispatchEvent(new Event('load'));
        expect(vi.getTimerCount()).toBe(1);
        const source = h.iframe.contentWindow;
        h.player.destroy();
        expect(document.contains(h.iframe)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
        expect(removeSpy).toHaveBeenCalledWith('message', handler);
        const before = h.sent.length;
        vi.advanceTimersByTime(1000);
        expect(h.sent.length).toBe(before);
        h.fromPlayer(JSON.stringify({ event: 'onStateChange', id: h.widgetId, info: 1 }), { source });
        expect(h.events.onStateChange).not.toHaveBeenCalled();
    });
});
