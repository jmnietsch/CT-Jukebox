// @vitest-environment jsdom
/*
 * YouTubeController drives the listener's player: it plays one song segment of a service
 * recording (start..end second), applies the song's loudness trim and reports progress.
 * In ChurchTools it runs on EmbedPlayer (postMessage to the embed iframe), so these tests
 * use the real EmbedPlayer and simulate the embed: commands are read from a spy on the
 * iframe's contentWindow.postMessage, player answers are MessageEvents from
 * https://www.youtube.com with the iframe as source. Nothing is loaded from the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '../data/types';
import { embedNamespace } from './embedPlayer';
import { YouTubeController, youTubeGlobals, type PlayerProgress } from './youtube';

const YT_ORIGIN = 'https://www.youtube.com';

function song(overrides: Partial<Song> = {}): Song {
    return {
        agendaItemId: 901,
        title: 'Ich folge dir',
        ccli: null,
        date: '2026-11-15',
        eventId: 2064,
        team: ['Anna'],
        position: 1,
        youtubeVideoId: 'vidA0000000',
        startSec: 30,
        endSec: 200,
        gainDb: 0,
        ...overrides,
    };
}

interface Harness {
    controller: YouTubeController;
    iframe: HTMLIFrameElement;
    widgetId: number;
    onEnded: ReturnType<typeof vi.fn>;
    onDuration: ReturnType<typeof vi.fn>;
    onError: ReturnType<typeof vi.fn>;
    progress: PlayerProgress[];
    sent: Array<Record<string, unknown>>;
    /** Commands sent to the embed, optionally only one func, as their args arrays. */
    commands(func?: string): unknown[][];
    /** Simulates the embed telling us something. */
    fromPlayer(event: string, info?: unknown): void;
    /** The embed reports ready, optionally after delivering a remembered volume. */
    ready(volume?: number): void;
    /** The embed reports position/state, then the controller's 250 ms poll runs. */
    tick(info: { currentTime?: number; playerState?: number; duration?: number }): void;
}

async function setup(): Promise<Harness> {
    const container = document.createElement('div');
    document.body.append(container);
    const onEnded = vi.fn();
    const onDuration = vi.fn();
    const onError = vi.fn();
    const progress: PlayerProgress[] = [];
    const controller = new YouTubeController(container, onEnded, onDuration, onError, (p) => progress.push(p));
    // initialize() awaits loadYouTubeApi(); let it create the player.
    await vi.advanceTimersByTimeAsync(0);
    const iframe = document.querySelector('iframe')!;
    const widgetId = Number(new URL(iframe.src).searchParams.get('widgetid'));
    const sent: Array<Record<string, unknown>> = [];
    vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation(((message: unknown) => {
        sent.push(JSON.parse(String(message)) as Record<string, unknown>);
    }) as Window['postMessage']);
    const fromPlayer = (event: string, info?: unknown) =>
        window.dispatchEvent(
            new MessageEvent('message', {
                data: JSON.stringify({ event, id: widgetId, info }),
                origin: YT_ORIGIN,
                source: iframe.contentWindow,
            }),
        );
    return {
        controller,
        iframe,
        widgetId,
        onEnded,
        onDuration,
        onError,
        progress,
        sent,
        commands(func) {
            return sent
                .filter((message) => message.event === 'command' && (func === undefined || message.func === func))
                .map((message) => message.args as unknown[]);
        },
        fromPlayer,
        ready(volume) {
            if (volume !== undefined) fromPlayer('initialDelivery', { volume });
            fromPlayer('onReady');
        },
        tick(info) {
            fromPlayer('infoDelivery', info);
            vi.advanceTimersByTime(250);
        },
    };
}

let h: Harness;

beforeEach(async () => {
    vi.useFakeTimers();
    h = await setup();
});

afterEach(() => {
    h.controller.destroy();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('YouTubeController: setup', () => {
    /**
     * Claim: Without the official API the controller uses the postMessage embed player and hides YouTube's own controls, keyboard and fullscreen.
     * Checks: window.YT is the embedNamespace; the iframe src has controls=0, disablekb=1, fs=0, rel=0 and enablejsapi=1.
     */
    it('uses the embed player with YouTube controls off', () => {
        expect(youTubeGlobals().YT).toBe(embedNamespace);
        const params = new URL(h.iframe.src).searchParams;
        expect(params.get('controls')).toBe('0');
        expect(params.get('disablekb')).toBe('1');
        expect(params.get('fs')).toBe('0');
        expect(params.get('rel')).toBe('0');
        expect(params.get('enablejsapi')).toBe('1');
    });

    /**
     * Claim: When the player becomes ready with no song selected, captions are switched off and the player is stopped.
     * Checks: after onReady the commands include setOption("captions","track",{}), unloadModule("captions"), unloadModule("cc") and stopVideo, and no loadVideoById/cueVideoById.
     */
    it('turns captions off and stops when ready without a song', () => {
        h.ready();
        expect(h.commands('setOption')).toEqual([['captions', 'track', {}]]);
        expect(h.commands('unloadModule')).toEqual([['captions'], ['cc']]);
        expect(h.commands('stopVideo')).toHaveLength(1);
        expect(h.commands('loadVideoById')).toHaveLength(0);
        expect(h.commands('cueVideoById')).toHaveLength(0);
    });

    /**
     * Claim: YouTube player errors are shown to the user with the error code.
     * Checks: an onError message with info 101 calls onError with a message containing "YouTube-Fehler 101".
     */
    it('reports player errors with the code', () => {
        h.ready();
        h.fromPlayer('onError', 101);
        expect(h.onError).toHaveBeenCalledWith(expect.stringContaining('YouTube-Fehler 101'));
    });
});

describe('YouTubeController: starting a song at its start second', () => {
    /**
     * Claim: Selecting a song with autoplay loads its video starting at the song's start second and ending at its end second.
     * Checks: exactly one loadVideoById command with {videoId:"vidA0000000", startSeconds:30, endSeconds:200}.
     */
    it('loads the video from the song start to the song end', () => {
        h.ready();
        h.controller.setSong(song(), true);
        expect(h.commands('loadVideoById')).toEqual([[{ videoId: 'vidA0000000', startSeconds: 30, endSeconds: 200 }]]);
    });

    /**
     * Claim: A song selected before the player is ready is cued (not played) at its start second as soon as the player is ready.
     * Checks: no command before onReady; after onReady one cueVideoById({videoId, startSeconds:30}) and no loadVideoById.
     */
    it('cues a song selected before the player was ready', () => {
        h.controller.setSong(song());
        expect(h.commands()).toHaveLength(0);
        h.ready();
        expect(h.commands('cueVideoById')).toEqual([[{ videoId: 'vidA0000000', startSeconds: 30 }]]);
        expect(h.commands('loadVideoById')).toHaveLength(0);
    });

    /**
     * Claim: Pressing play on a cued song starts it from its start second; pressing play again while it plays only resumes.
     * Checks: after setSong(song) and play(): one loadVideoById with start 30/end 200 and no playVideo; after the embed reports playing (state 1) at 60 s and pause()+play(): pauseVideo then playVideo, still only one loadVideoById.
     */
    it('starts a cued song at its start, then resumes in place', () => {
        h.ready();
        h.controller.setSong(song());
        h.controller.play();
        expect(h.commands('loadVideoById')).toEqual([[{ videoId: 'vidA0000000', startSeconds: 30, endSeconds: 200 }]]);
        expect(h.commands('playVideo')).toHaveLength(0);

        h.fromPlayer('onStateChange', 1);
        h.tick({ currentTime: 60, playerState: 1 });
        h.controller.pause();
        h.controller.play();
        expect(h.commands('pauseVideo')).toHaveLength(1);
        expect(h.commands('playVideo')).toHaveLength(1);
        expect(h.commands('loadVideoById')).toHaveLength(1);
    });

    /**
     * Claim: Selecting a song without timing (not yet marked in the recording) does not load or cue it; the player is stopped instead.
     * Checks: setSong with startSec/endSec null and autoplay sends exactly one more stopVideo and no loadVideoById, cueVideoById or playVideo.
     */
    it('does not load a song without timing and stops the player', () => {
        h.ready();
        const before = h.commands('stopVideo').length;
        h.controller.setSong(song({ startSec: null, endSec: null }), true);
        expect(h.commands('stopVideo').length).toBe(before + 1);
        expect(h.commands('loadVideoById')).toHaveLength(0);
        expect(h.commands('cueVideoById')).toHaveLength(0);
        expect(h.commands('playVideo')).toHaveLength(0);
    });

    /**
     * Claim: Pressing play on a song without timing does not start the player in any way, not even resuming the video of the song played before.
     * Checks: case 1: fresh player, setSong(untimed) then play() sends no loadVideoById, cueVideoById or playVideo. Case 2: a timed song was loaded and played first; after switching to an untimed song, play() sends no further loadVideoById, cueVideoById or playVideo.
     * Fixed bug: play() fell through to player.playVideo() for a song without timing, resuming whatever video was loaded.
     */
    it('play() on a song without timing sends no playVideo', () => {
        h.ready();
        h.controller.setSong(song({ startSec: null, endSec: null }), true);
        h.controller.play();
        expect(h.commands('loadVideoById')).toHaveLength(0);
        expect(h.commands('cueVideoById')).toHaveLength(0);
        expect(h.commands('playVideo')).toHaveLength(0);

        h.controller.setSong(song(), true);
        h.controller.play();
        expect(h.commands('loadVideoById').length + h.commands('playVideo').length).toBeGreaterThan(0);
        const counts = () => ['loadVideoById', 'cueVideoById', 'playVideo'].map((name) => h.commands(name).length);
        h.controller.setSong(song({ startSec: null, endSec: null }), false);
        const before = counts();
        h.controller.play();
        expect(counts()).toEqual(before);
    });
});

describe('YouTubeController: stopping at the end second', () => {
    /**
     * Claim: When playback reaches the song's end second, the player is paused and the app is told the song ended (once), so it can advance.
     * Checks: after a poll with currentTime 199.96 and state playing: one pauseVideo command and onEnded called once; two more polls at 201 s do not call onEnded or pause again.
     */
    it('pauses at the end second and reports the end once', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ currentTime: 120, playerState: 1 });
        expect(h.onEnded).not.toHaveBeenCalled();
        expect(h.commands('pauseVideo')).toHaveLength(0);

        h.tick({ currentTime: 199.96, playerState: 1 });
        expect(h.commands('pauseVideo')).toHaveLength(1);
        expect(h.onEnded).toHaveBeenCalledTimes(1);

        h.tick({ currentTime: 201 });
        h.tick({ currentTime: 202 });
        expect(h.onEnded).toHaveBeenCalledTimes(1);
        expect(h.commands('pauseVideo')).toHaveLength(1);
    });

    /**
     * Claim: When the embed itself reports the video ended (state 0), the app is told the song ended, once.
     * Checks: two onStateChange(0) messages call onEnded exactly once.
     */
    it('reports the end once when the embed says ended', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.fromPlayer('onStateChange', 0);
        h.fromPlayer('onStateChange', 0);
        expect(h.onEnded).toHaveBeenCalledTimes(1);
    });

    /**
     * Claim: Pressing play after a song finished restarts it from its start second instead of resuming past the end.
     * Checks: after the end was reached, play() sends a second loadVideoById with startSeconds 30 and endSeconds 200, and no playVideo.
     */
    it('restarts a finished song from its start', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ currentTime: 200, playerState: 1 });
        expect(h.onEnded).toHaveBeenCalledTimes(1);
        h.controller.play();
        expect(h.commands('loadVideoById')).toEqual([
            [{ videoId: 'vidA0000000', startSeconds: 30, endSeconds: 200 }],
            [{ videoId: 'vidA0000000', startSeconds: 30, endSeconds: 200 }],
        ]);
        expect(h.commands('playVideo')).toHaveLength(0);
    });

    /**
     * Claim: If playback is found more than a second before the song's start while playing, it is moved back to the start second; within one second of the start it is left alone.
     * Checks: with start 30 s and state playing: a poll at 10 s sends seekTo(30, true); a poll at 28.9 s (1.1 s early) sends a second seekTo(30, true); polls at 29.0 s (exactly 1 s early) and 29.5 s send no further seekTo.
     */
    it('moves playback back to the start when it is before the song', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ currentTime: 10, playerState: 1 });
        expect(h.commands('seekTo')).toEqual([[30, true]]);
        h.tick({ currentTime: 28.9, playerState: 1 });
        expect(h.commands('seekTo')).toEqual([
            [30, true],
            [30, true],
        ]);
        h.tick({ currentTime: 29, playerState: 1 });
        h.tick({ currentTime: 29.5, playerState: 1 });
        expect(h.commands('seekTo')).toHaveLength(2);
    });
});

describe('YouTubeController: seeking and pausing', () => {
    /**
     * Claim: Seeking from the app's timeline stays inside the current song: before its start goes to the start, past its end to half a second before the end.
     * Checks: seekTo(5) sends seekTo(30,true), seekTo(999) sends seekTo(199.5,true), seekTo(90) sends seekTo(90,true).
     */
    it('clamps seeks to the song segment', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.controller.seekTo(5);
        h.controller.seekTo(999);
        h.controller.seekTo(90);
        expect(h.commands('seekTo')).toEqual([
            [30, true],
            [199.5, true],
            [90, true],
        ]);
    });

    /**
     * Claim: Seeking does nothing before the player is ready or for a song without timing.
     * Checks: seekTo before onReady and seekTo with a timing-less song after onReady send no seekTo command.
     */
    it('ignores seeks before ready or without timing', () => {
        h.controller.setSong(song());
        h.controller.seekTo(50);
        h.ready();
        h.controller.setSong(song({ startSec: null, endSec: null }));
        h.controller.seekTo(50);
        expect(h.commands('seekTo')).toHaveLength(0);
    });
});

describe('YouTubeController: per-song volume (only quieter, never louder)', () => {
    /**
     * Claim: A song's negative loudness trim lowers the player volume accordingly when the song is selected.
     * Checks: at listener volume 100, selecting a song with gainDb -6 sends setVolume(50) (10^(-6/20) ≈ 0.501).
     */
    it('lowers the volume by the song trim', () => {
        h.ready();
        h.controller.setSong(song({ gainDb: -6 }), true);
        expect(h.commands('setVolume').at(-1)).toEqual([50]);
    });

    /**
     * Claim: A positive trim never makes a song louder than the listener's volume.
     * Checks: at listener volume 40 (remembered by the player), selecting a song with gainDb +6 sends setVolume(40), not more.
     */
    it('never raises the volume above the listener volume', () => {
        h.ready(40);
        h.controller.setSong(song({ gainDb: 6 }), true);
        expect(h.commands('setVolume').at(-1)).toEqual([40]);
    });

    /**
     * Claim: The player's remembered volume is kept as the listener's volume and the trim is applied on top of it.
     * Checks: with a delivered volume of 40 before onReady and a song gainDb -6 selected before ready, the setVolume sent on ready is 20; progress reports volume 40.
     */
    it('applies the trim to the remembered listener volume', () => {
        h.controller.setSong(song({ gainDb: -6 }));
        h.ready(40);
        expect(h.commands('setVolume')).toEqual([[20]]);
        vi.advanceTimersByTime(250);
        expect(h.progress.at(-1)!.volume).toBe(40);
    });

    /**
     * Claim: Switching from a trimmed song to an untrimmed one restores the full listener volume.
     * Checks: after a gainDb -6 song (setVolume 50), selecting a gainDb 0 song sends setVolume(100).
     */
    it('restores the volume for the next untrimmed song', () => {
        h.ready();
        h.controller.setSong(song({ gainDb: -6 }), true);
        h.controller.setSong(song({ agendaItemId: 903, startSec: 300, endSec: 480, gainDb: 0 }), true);
        expect(h.commands('setVolume').slice(-2)).toEqual([[50], [100]]);
    });

    /**
     * Claim: The listener's volume slider is clamped to 0-100, combined with the song trim, and raising it lifts a mute.
     * Checks: with a gainDb -6 song: setVolume(150) sends 50 (100 trimmed) and setVolume(-20) sends 0 (clamped to 0); toggleMute() sends a mute command, setVolume(0) while muted sends 0 and no unMute, then setVolume(30) sends 15 and exactly one unMute command.
     */
    it('clamps the listener volume, trims it and unmutes on raise', () => {
        h.ready();
        h.controller.setSong(song({ gainDb: -6 }), true);
        h.controller.setVolume(150);
        expect(h.commands('setVolume').at(-1)).toEqual([50]);
        h.controller.setVolume(-20);
        expect(h.commands('setVolume').at(-1)).toEqual([0]);
        h.controller.toggleMute();
        expect(h.commands('mute')).toHaveLength(1);
        h.controller.setVolume(0);
        expect(h.commands('setVolume').at(-1)).toEqual([0]);
        expect(h.commands('unMute')).toHaveLength(0);
        h.controller.setVolume(30);
        expect(h.commands('setVolume').at(-1)).toEqual([15]);
        expect(h.commands('unMute')).toHaveLength(1);
    });
});

describe('YouTubeController: state and progress', () => {
    /**
     * Claim: Progress reported to the app follows the player: time, playing while state is playing, not playing when paused, and mute.
     * Checks: progress after a poll with state 1 at 45 s is {time:45, playing:true, muted:false, volume:100}; after state 2 at 46 s with muted:true it is {time:46, playing:false, muted:true, volume:100}.
     */
    it('reports position, playing/paused and mute to the app', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ currentTime: 45, playerState: 1 });
        expect(h.progress.at(-1)).toEqual({ time: 45, playing: true, muted: false, volume: 100 });
        h.fromPlayer('infoDelivery', { muted: true });
        h.tick({ currentTime: 46, playerState: 2 });
        expect(h.progress.at(-1)).toEqual({ time: 46, playing: false, muted: true, volume: 100 });
    });

    /**
     * Claim: The video's duration is reported to the app once known, and only again when it changes.
     * Checks: after polls delivering duration 3600 twice, onDuration was called with 3600 once and controller.duration is 3600.
     */
    it('reports the video duration once known', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ duration: 3600 });
        h.tick({ duration: 3600 });
        expect(h.onDuration.mock.calls.filter(([d]) => d === 3600)).toHaveLength(1);
        expect(h.controller.duration).toBe(3600);
    });

    /**
     * Claim: After destroy the controller stops polling the player.
     * Checks: no progress entries are added in the 1 s after destroy().
     */
    it('stops polling after destroy', () => {
        h.ready();
        h.controller.destroy();
        const count = h.progress.length;
        vi.advanceTimersByTime(1000);
        expect(h.progress.length).toBe(count);
    });
});

describe('YouTubeController: switching songs', () => {
    /**
     * Claim: Switching to another song in the same service video loads the new segment, keeps the known duration, and its own end is enforced again.
     * Checks: after song 1 ended (onEnded 1x), setSong(song 2, same video, 300-480 s, autoplay) sends loadVideoById({vidA, 300, 480}); onDuration is not reset to 0; a poll at 480 s calls onEnded a second time.
     */
    it('plays another song in the same video and stops at its end', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ currentTime: 200, playerState: 1, duration: 3600 });
        expect(h.onEnded).toHaveBeenCalledTimes(1);
        h.onDuration.mockClear();

        h.controller.setSong(song({ agendaItemId: 903, startSec: 300, endSec: 480 }), true);
        expect(h.commands('loadVideoById').at(-1)).toEqual([
            { videoId: 'vidA0000000', startSeconds: 300, endSeconds: 480 },
        ]);
        expect(h.onDuration).not.toHaveBeenCalledWith(0);
        expect(h.controller.duration).toBe(3600);

        h.tick({ currentTime: 480, playerState: 1 });
        expect(h.onEnded).toHaveBeenCalledTimes(2);
    });

    /**
     * Claim: Switching to a song in a different video loads that video at the song start and resets the known duration until the new one arrives.
     * Checks: setSong(song in vidB, 12-150 s, autoplay) sends loadVideoById({vidB, 12, 150}), calls onDuration(0), controller.duration is 0, and a poll delivering 1800 then reports 1800.
     */
    it('plays a song from another video and resets the duration', () => {
        h.ready();
        h.controller.setSong(song(), true);
        h.tick({ currentTime: 60, playerState: 1, duration: 3600 });
        h.controller.setSong(song({ youtubeVideoId: 'vidB0000000', startSec: 12, endSec: 150 }), true);
        expect(h.commands('loadVideoById').at(-1)).toEqual([
            { videoId: 'vidB0000000', startSeconds: 12, endSeconds: 150 },
        ]);
        expect(h.onDuration).toHaveBeenLastCalledWith(0);
        expect(h.controller.duration).toBe(0);
        h.tick({ duration: 1800 });
        expect(h.onDuration).toHaveBeenLastCalledWith(1800);
    });

    /**
     * Claim: Deselecting the song stops the player.
     * Checks: setSong(null) after a playing song sends one more stopVideo command.
     */
    it('stops when the song is deselected', () => {
        h.ready();
        h.controller.setSong(song(), true);
        const before = h.commands('stopVideo').length;
        h.controller.setSong(null);
        expect(h.commands('stopVideo').length).toBe(before + 1);
    });
});

describe('loadYouTubeApi', () => {
    /** A fresh module instance (its cached script promise starts empty) without window.YT. */
    async function freshModule() {
        vi.resetModules();
        const module = await import('./youtube');
        delete module.youTubeGlobals().YT;
        delete module.youTubeGlobals().onYouTubeIframeAPIReady;
        // Capture the script instead of inserting it, so nothing is ever fetched.
        const appended: Node[] = [];
        vi.spyOn(document.head, 'append').mockImplementation((...nodes: Array<Node | string>) => {
            for (const node of nodes) if (typeof node !== 'string') appended.push(node);
        });
        return { module, appended };
    }

    /**
     * Claim: By default (inside ChurchTools) no YouTube script is loaded; the postMessage embed player is installed as window.YT.
     * Checks: loadYouTubeApi() resolves, window.YT is embedNamespace's Player, and nothing was appended to <head>.
     */
    it('installs the embed player without loading a script', async () => {
        const { module, appended } = await freshModule();
        await module.loadYouTubeApi();
        expect(module.youTubeGlobals().YT?.Player).toBe((await import('./embedPlayer')).embedNamespace.Player);
        expect(appended).toHaveLength(0);
    });

    /**
     * Claim: The official API is loaded only when asked for, once, and the promise resolves when YouTube signals it is ready.
     * Checks: loadYouTubeApi(true) twice appends exactly one async <script src="https://www.youtube.com/iframe_api">, returns the same promise, which is still pending until window.onYouTubeIframeAPIReady() is called and then resolves.
     */
    it('loads the official script once and waits for its ready callback', async () => {
        const { module, appended } = await freshModule();
        const first = module.loadYouTubeApi(true);
        const second = module.loadYouTubeApi(true);
        expect(second).toBe(first);
        expect(appended).toHaveLength(1);
        const script = appended[0] as HTMLScriptElement;
        expect(script.tagName).toBe('SCRIPT');
        expect(script.src).toBe('https://www.youtube.com/iframe_api');
        expect(script.async).toBe(true);

        let resolved = false;
        void first.then(() => (resolved = true));
        await Promise.resolve();
        expect(resolved).toBe(false);
        module.youTubeGlobals().onYouTubeIframeAPIReady!();
        await first;
        expect(resolved).toBe(true);
    });

    /**
     * Claim: If the official script cannot load (e.g. blocked by CSP), the caller gets a German error message instead of waiting forever.
     * Checks: firing the script's onerror rejects loadYouTubeApi(true) with "Der YouTube-Player konnte nicht geladen werden.".
     */
    it('rejects with a message when the script fails to load', async () => {
        const { module, appended } = await freshModule();
        const loading = module.loadYouTubeApi(true);
        const script = appended[0] as HTMLScriptElement;
        script.onerror!(new Event('error'));
        await expect(loading).rejects.toThrow('Der YouTube-Player konnte nicht geladen werden.');
    });

    /**
     * Claim: If a player API is already present, loadYouTubeApi leaves it alone, even when the official API is requested.
     * Checks: with window.YT set to a custom namespace, loadYouTubeApi(true) resolves, window.YT is unchanged and no script was appended.
     */
    it('keeps an already loaded player API', async () => {
        const { module, appended } = await freshModule();
        const custom = { Player: embedNamespace.Player };
        module.youTubeGlobals().YT = custom;
        await module.loadYouTubeApi(true);
        expect(module.youTubeGlobals().YT).toBe(custom);
        expect(appended).toHaveLength(0);
    });
});
