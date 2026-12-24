// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '../data/types';
import type { PlayerProgress } from '../player/youtube';
import { createTransport, type TransportHandlers } from './transport';

const SONG: Song = {
    agendaItemId: 1,
    title: 'Lied',
    ccli: null,
    date: '2026-11-15',
    eventId: 1,
    team: [],
    position: 1,
    youtubeVideoId: 'vid',
    startSec: 60,
    endSec: 180,
    gainDb: 0,
};
const UNTIMED: Song = { ...SONG, agendaItemId: 2, startSec: null, endSec: null };
const progress = (p: Partial<PlayerProgress>): PlayerProgress => ({
    time: 60,
    playing: false,
    muted: false,
    volume: 100,
    ...p,
});

let root: HTMLElement;
let handlers: { [K in keyof TransportHandlers]: ReturnType<typeof vi.fn> };
beforeEach(() => {
    root = document.createElement('section');
    document.body.replaceChildren(root);
    handlers = {
        onPrevious: vi.fn(),
        onNext: vi.fn(),
        onPlayPause: vi.fn(),
        onMute: vi.fn(),
        onVolume: vi.fn(),
        onShuffle: vi.fn(),
        onAutoplay: vi.fn(),
        onSeek: vi.fn(),
    };
});
const setup = () => createTransport(root, handlers as unknown as TransportHandlers);
const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;

describe('createTransport', () => {
    /**
     * Claim: Playback controls are disabled until a song with time marks is reported, then enabled.
     * Checks: disabled flags of play, mute, volume and seek initially, for an untimed song and for a timed one.
     */
    it('enables controls only for songs with marks', () => {
        const transport = setup();
        const controls = () =>
            ['play-toggle', 'mute-toggle', 'volume-slider', 'song-seek'].map((id) => el<HTMLInputElement>(id).disabled);
        expect(controls()).toEqual([true, true, true, true]);
        transport.updateProgress(UNTIMED, progress({}));
        expect(controls()).toEqual([true, true, true, true]);
        transport.updateProgress(SONG, progress({}));
        expect(controls()).toEqual([false, false, false, false]);
    });

    /**
     * Claim: The seek bar spans the song (not the video) and positions outside it are clamped.
     * Checks: seek min/max, length label, and time label/value for video times 90, 30 (before start) and 500 (after end).
     */
    it('shows the position relative to the song and clamps it', () => {
        const transport = setup();
        transport.updateProgress(SONG, progress({ time: 90 }));
        expect([el<HTMLInputElement>('song-seek').min, el<HTMLInputElement>('song-seek').max]).toEqual(['60', '180']);
        expect(el('song-length').textContent).toBe('02:00');
        expect(el('song-time').textContent).toBe('00:30');
        expect(el<HTMLInputElement>('song-seek').value).toBe('90');
        transport.updateProgress(SONG, progress({ time: 30 }));
        expect(el('song-time').textContent).toBe('00:00');
        expect(el<HTMLInputElement>('song-seek').value).toBe('60');
        transport.updateProgress(SONG, progress({ time: 500 }));
        expect(el('song-time').textContent).toBe('02:00');
        expect(el<HTMLInputElement>('song-seek').value).toBe('180');
    });

    /**
     * Claim: While the listener drags the seek bar, progress reports do not move it; releasing
     * it seeks to the chosen video second.
     * Checks: time label after an input event and a later progress report, and onSeek argument after change.
     */
    it('does not fight the user while scrubbing and seeks on release', () => {
        const transport = setup();
        transport.updateProgress(SONG, progress({ time: 60 }));
        const seek = el<HTMLInputElement>('song-seek');
        seek.value = '150';
        seek.dispatchEvent(new Event('input'));
        expect(el('song-time').textContent).toBe('01:30');
        transport.updateProgress(SONG, progress({ time: 70 }));
        expect(el('song-time').textContent).toBe('01:30');
        seek.dispatchEvent(new Event('change'));
        expect(handlers.onSeek).toHaveBeenCalledExactlyOnceWith(150);
        transport.updateProgress(SONG, progress({ time: 70 }));
        expect(el('song-time').textContent).toBe('00:10');
    });

    /**
     * Claim: The play button shows "Pausieren" while playing and "Abspielen" otherwise; muted or
     * zero volume shows the "Ton an" state with the slider at 0.
     * Checks: aria-labels of play and mute buttons, mute aria-pressed, and slider value for
     * muted (volume 70), unmuted volume 70, and unmuted volume 0.
     */
    it('reflects playing and muted state', () => {
        const transport = setup();
        expect(el('play-toggle').getAttribute('aria-label')).toBe('Abspielen');
        transport.updateProgress(SONG, progress({ playing: true, muted: true, volume: 70 }));
        expect(el('play-toggle').getAttribute('aria-label')).toBe('Pausieren');
        expect(el('mute-toggle').getAttribute('aria-label')).toBe('Ton an');
        expect(el('mute-toggle').getAttribute('aria-pressed')).toBe('true');
        expect(el<HTMLInputElement>('volume-slider').value).toBe('0');
        transport.updateProgress(SONG, progress({ playing: false, volume: 70 }));
        expect(el('play-toggle').getAttribute('aria-label')).toBe('Abspielen');
        expect(el('mute-toggle').getAttribute('aria-label')).toBe('Ton aus');
        expect(el('mute-toggle').getAttribute('aria-pressed')).toBe('false');
        expect(el<HTMLInputElement>('volume-slider').value).toBe('70');
        transport.updateProgress(SONG, progress({ muted: false, volume: 0 }));
        expect(el('mute-toggle').getAttribute('aria-label')).toBe('Ton an');
        expect(el('mute-toggle').getAttribute('aria-pressed')).toBe('true');
        expect(el<HTMLInputElement>('volume-slider').value).toBe('0');
    });

    /**
     * Claim: A focused volume slider is not overwritten by progress reports.
     * Checks: slider value stays at the user's 30 after a report with volume 80 while focused.
     */
    it('leaves a focused volume slider alone', () => {
        const transport = setup();
        transport.updateProgress(SONG, progress({}));
        const slider = el<HTMLInputElement>('volume-slider');
        slider.focus();
        slider.value = '30';
        transport.updateProgress(SONG, progress({ volume: 80 }));
        expect(slider.value).toBe('30');
    });

    /**
     * Claim: Each button and the volume slider call their handler.
     * Checks: call counts of onPrevious, onNext, onPlayPause, onMute, onShuffle, onAutoplay and onVolume(55).
     */
    it('wires buttons to handlers', () => {
        const transport = setup();
        transport.updateProgress(SONG, progress({}));
        for (const id of [
            'previous-button',
            'next-button',
            'play-toggle',
            'mute-toggle',
            'shuffle-button',
            'autoplay-button',
        ])
            el(id).click();
        const slider = el<HTMLInputElement>('volume-slider');
        slider.value = '55';
        slider.dispatchEvent(new Event('input'));
        for (const name of ['onPrevious', 'onNext', 'onPlayPause', 'onMute', 'onShuffle', 'onAutoplay'] as const) {
            expect(handlers[name]).toHaveBeenCalledTimes(1);
        }
        expect(handlers.onVolume).toHaveBeenCalledExactlyOnceWith(55);
    });

    /**
     * Claim: Shuffle, autoplay and "up next" setters update what the listener sees.
     * Checks: aria-pressed of shuffle and autoplay buttons and #up-next text.
     */
    it('shows shuffle, autoplay and up-next state', () => {
        const transport = setup();
        transport.setShuffle(true);
        transport.setAutoplay(true);
        transport.setUpNext('Als Nächstes: X');
        expect(el('shuffle-button').getAttribute('aria-pressed')).toBe('true');
        expect(el('autoplay-button').getAttribute('aria-pressed')).toBe('true');
        expect(el('up-next').textContent).toBe('Als Nächstes: X');
        transport.setShuffle(false);
        expect(el('shuffle-button').getAttribute('aria-pressed')).toBe('false');
    });
});
