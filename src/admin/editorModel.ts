import {
    MANUAL_KEY,
    type ManualSegment,
    type RecordingEntry,
    type SegmentKind,
    type SegmentOverride,
    type SegmentTiming,
} from '../catalog/types';
import { normalizeGainDb } from '../jukebox/lib/gain';
import type { TimingDraft } from '../jukebox/editor/timings';
import { t } from '../i18n/i18n';

/*
 * The timing editor's state, kept apart from the DOM so it can be tested: drafts per agenda
 * item while marking, and the conversion to and from the stored RecordingEntry.
 */

/** Timings are stored to a tenth of a second; the player reports more digits than that. */
export function roundTenth(seconds: number): number {
    return Math.round(seconds * 10) / 10;
}

/** "1:02:03.4" / "02:03.4"; tenths only when asked. */
export function formatClock(seconds: number | null | undefined, tenths = false): string {
    if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '–';
    const value = Math.max(0, tenths ? roundTenth(seconds) : Math.floor(seconds));
    const whole = Math.floor(value);
    const hours = Math.floor(whole / 3600);
    const minutes = Math.floor((whole % 3600) / 60);
    const rest = whole % 60;
    const mmss = `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
    const fraction = tenths ? `,${Math.round((value - whole) * 10) % 10}` : '';
    return `${hours > 0 ? `${hours}:` : ''}${mmss}${fraction}`;
}

/**
 * Segment keys as stored: the agenda item id ("123") or a hand-added segment ("m1").
 * Sorted agenda ids first (numerically), then hand-added ones by number.
 */
export function compareKeys(a: string, b: string): number {
    const manualA = MANUAL_KEY.exec(a);
    const manualB = MANUAL_KEY.exec(b);
    if (manualA && manualB) return Number(manualA[1]) - Number(manualB[1]);
    if (manualA || manualB) return manualA ? 1 : -1;
    return Number(a) - Number(b);
}

/** The next free key for a hand-added segment. */
export function nextManualKey(keys: Iterable<string>): string {
    let max = 0;
    for (const key of keys) {
        const match = MANUAL_KEY.exec(key);
        if (match) max = Math.max(max, Number(match[1]));
    }
    if (max >= 999) throw new Error(t('Höchstens 999 eigene Abschnitte pro Gottesdienst.'));
    return `m${max + 1}`;
}

/** Drafts for all segments that have a timing; the video is the segment's own or the service's. */
export function draftsFromEntry(entry: RecordingEntry | undefined): Map<string, TimingDraft> {
    const drafts = new Map<string, TimingDraft>();
    for (const [key, timing] of Object.entries(entry?.timings ?? {})) {
        drafts.set(key, {
            youtubeVideoId: timing.youtubeVideoId ?? entry?.youtubeVideoId ?? '',
            startSec: timing.startSec,
            endSec: timing.endSec,
            gainDb: normalizeGainDb(timing.gainDb),
        });
    }
    return drafts;
}

/** Splits "Ostern, Taufe ,ostern" into ["ostern", "taufe"]. */
export function parseTags(text: string): string[] {
    const tags = text
        .split(',')
        .map((tag) => tag.trim().toLocaleLowerCase('de'))
        .filter(Boolean);
    return [...new Set(tags)];
}

/**
 * The override to store for an item, or undefined when it says nothing beyond the
 * Ablaufplan's suggestion (so entries stay small: values are capped at 10,000 characters).
 */
export function makeOverride(
    autoKind: SegmentKind | null,
    chosen: SegmentKind | 'none' | 'auto',
    tags: string[],
    without: number[] = [],
    hidden = false,
    title = '',
    songId?: number,
): SegmentOverride | undefined {
    const override: SegmentOverride = {};
    if (chosen !== 'auto' && chosen !== (autoKind ?? 'none')) override.kind = chosen;
    if (tags.length > 0) override.tags = tags;
    if (without.length > 0) override.without = [...new Set(without)].sort((a, b) => a - b);
    if (hidden) override.hidden = true;
    if (title.trim()) override.title = title.trim();
    if (songId !== undefined) override.songId = songId;
    return Object.keys(override).length > 0 ? override : undefined;
}

export interface EntryInput {
    eventId: number;
    youtubeVideoId: string | null;
    drafts: ReadonlyMap<string, TimingDraft>;
    overrides: ReadonlyMap<number, SegmentOverride>;
    manual: ReadonlyMap<string, ManualSegment>;
    now: Date;
    by?: { personId: number; name: string };
    /** The recording's YouTube title, when known (see RecordingEntry.videoTitle). */
    videoTitle?: string | null;
    /** The service is hidden in the Verwaltung; saving in the editor keeps it so. */
    hidden?: boolean;
}

/** Problems that keep the editor from saving, one per item, in German. */
export function draftProblems(drafts: ReadonlyMap<string, TimingDraft>, titleOf: (key: string) => string): string[] {
    const problems: string[] = [];
    for (const [id, draft] of drafts) {
        if (draft.startSec === null && draft.endSec === null) continue;
        if (draft.startSec === null || draft.endSec === null) {
            problems.push(
                draft.startSec === null
                    ? t('„{title}“: Start fehlt.', { title: titleOf(id) })
                    : t('„{title}“: Ende fehlt.', { title: titleOf(id) }),
            );
        } else if (!(draft.endSec > draft.startSec) || draft.startSec < 0) {
            problems.push(t('„{title}“: das Ende liegt nicht nach dem Start.', { title: titleOf(id) }));
        } else if (!draft.youtubeVideoId) {
            problems.push(t('„{title}“: kein Video.', { title: titleOf(id) }));
        }
    }
    return problems;
}

/**
 * The entry to store. Drafts without any mark are left out (that is how a timing is
 * deleted); incomplete ones must be caught with draftProblems first.
 */
export function entryFromDrafts(input: EntryInput): RecordingEntry {
    const timings: Record<string, SegmentTiming> = {};
    const keys = [...input.drafts.keys()].sort(compareKeys);
    for (const key of keys) {
        // A hand-added segment that was deleted takes its timing with it.
        if (MANUAL_KEY.test(key) && !input.manual.has(key)) continue;
        const draft = input.drafts.get(key)!;
        if (draft.startSec === null || draft.endSec === null) continue;
        const timing: SegmentTiming = {
            startSec: roundTenth(draft.startSec),
            endSec: roundTenth(draft.endSec),
            gainDb: normalizeGainDb(draft.gainDb),
        };
        if (draft.youtubeVideoId && draft.youtubeVideoId !== input.youtubeVideoId) {
            timing.youtubeVideoId = draft.youtubeVideoId;
        }
        timings[key] = timing;
    }
    const entry: RecordingEntry = {
        version: 1,
        eventId: input.eventId,
        youtubeVideoId: input.youtubeVideoId,
        timings,
        updatedAt: input.now.toISOString(),
    };
    if (input.videoTitle?.trim()) entry.videoTitle = input.videoTitle.trim();
    if (input.hidden) entry.hidden = true;
    const overrideIds = [...input.overrides.keys()].sort((a, b) => a - b);
    if (overrideIds.length > 0) {
        entry.segments = Object.fromEntries(overrideIds.map((id) => [String(id), input.overrides.get(id)!]));
    }
    const manualKeys = [...input.manual.keys()].sort(compareKeys);
    if (manualKeys.length > 0) {
        entry.manual = Object.fromEntries(
            manualKeys.map((key) => {
                const { tags, without, hidden, ...rest } = input.manual.get(key)!;
                return [
                    key,
                    {
                        ...rest,
                        title: rest.title.trim(),
                        ...(tags && tags.length > 0 ? { tags } : {}),
                        ...(without && without.length > 0
                            ? { without: [...new Set(without)].sort((a, b) => a - b) }
                            : {}),
                        ...(hidden ? { hidden: true } : {}),
                    },
                ];
            }),
        );
    }
    if (input.by) entry.updatedBy = input.by;
    return entry;
}

/** Timings or overrides whose agenda item is gone (Ablaufplan edited, risk R4). */
export function orphanIds(
    drafts: ReadonlyMap<string, TimingDraft>,
    overrides: ReadonlyMap<number, SegmentOverride>,
    agendaItemIds: ReadonlySet<number>,
): number[] {
    const fromDrafts = [...drafts.keys()].filter((key) => /^\d+$/.test(key)).map(Number);
    const ids = new Set([...fromDrafts, ...overrides.keys()]);
    return [...ids].filter((id) => !agendaItemIds.has(id)).sort((a, b) => a - b);
}

export type EditorAction = 'toggle-play' | 'seek' | 'mark-start' | 'mark-end' | 'next-item' | 'previous-item';

export interface EditorKey {
    key: string;
    shiftKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    targetTag?: string;
    targetEditable?: boolean;
}

/**
 * Keyboard shortcuts of the editor: Space play/pause, ←/→ 5 s (with Shift 1 s), S start,
 * E end, ↑/↓ previous/next item. Fields keep their keys.
 */
export function editorShortcut(info: EditorKey): { action: EditorAction; seconds?: number } | null {
    if (info.ctrlKey || info.metaKey || info.altKey) return null;
    const tag = info.targetTag ?? '';
    if (info.targetEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return null;
    if (info.key === ' ' && (tag === 'BUTTON' || tag === 'A')) return null;
    const step = info.shiftKey ? 1 : 5;
    switch (info.key) {
        case ' ':
            return { action: 'toggle-play' };
        case 'ArrowLeft':
            return { action: 'seek', seconds: -step };
        case 'ArrowRight':
            return { action: 'seek', seconds: step };
        case 'ArrowUp':
            return { action: 'previous-item' };
        case 'ArrowDown':
            return { action: 'next-item' };
        case 's':
        case 'S':
            return { action: 'mark-start' };
        case 'e':
        case 'E':
            return { action: 'mark-end' };
        default:
            return null;
    }
}
