import type { RecordingEntry, SegmentKind, SegmentOverride, SegmentTiming } from '../catalog/types';
import { normalizeGainDb } from '../jukebox/lib/gain';
import type { TimingDraft } from '../jukebox/editor/timings';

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

/** Drafts for all items that have a timing; the video is the item's own or the service's. */
export function draftsFromEntry(entry: RecordingEntry | undefined): Map<number, TimingDraft> {
    const drafts = new Map<number, TimingDraft>();
    for (const [key, timing] of Object.entries(entry?.timings ?? {})) {
        drafts.set(Number(key), {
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
): SegmentOverride | undefined {
    const override: SegmentOverride = {};
    if (chosen !== 'auto' && chosen !== (autoKind ?? 'none')) override.kind = chosen;
    if (tags.length > 0) override.tags = tags;
    return Object.keys(override).length > 0 ? override : undefined;
}

export interface EntryInput {
    eventId: number;
    youtubeVideoId: string | null;
    drafts: ReadonlyMap<number, TimingDraft>;
    overrides: ReadonlyMap<number, SegmentOverride>;
    now: Date;
    by?: { personId: number; name: string };
}

/** Problems that keep the editor from saving, one per item, in German. */
export function draftProblems(drafts: ReadonlyMap<number, TimingDraft>, titleOf: (id: number) => string): string[] {
    const problems: string[] = [];
    for (const [id, draft] of drafts) {
        if (draft.startSec === null && draft.endSec === null) continue;
        if (draft.startSec === null || draft.endSec === null) {
            problems.push(`„${titleOf(id)}“: ${draft.startSec === null ? 'Start' : 'Ende'} fehlt.`);
        } else if (!(draft.endSec > draft.startSec) || draft.startSec < 0) {
            problems.push(`„${titleOf(id)}“: das Ende liegt nicht nach dem Start.`);
        } else if (!draft.youtubeVideoId) {
            problems.push(`„${titleOf(id)}“: kein Video.`);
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
    const ids = [...input.drafts.keys()].sort((a, b) => a - b);
    for (const id of ids) {
        const draft = input.drafts.get(id)!;
        if (draft.startSec === null || draft.endSec === null) continue;
        const timing: SegmentTiming = {
            startSec: roundTenth(draft.startSec),
            endSec: roundTenth(draft.endSec),
            gainDb: normalizeGainDb(draft.gainDb),
        };
        if (draft.youtubeVideoId && draft.youtubeVideoId !== input.youtubeVideoId) {
            timing.youtubeVideoId = draft.youtubeVideoId;
        }
        timings[String(id)] = timing;
    }
    const entry: RecordingEntry = {
        version: 1,
        eventId: input.eventId,
        youtubeVideoId: input.youtubeVideoId,
        timings,
        updatedAt: input.now.toISOString(),
    };
    const overrideIds = [...input.overrides.keys()].sort((a, b) => a - b);
    if (overrideIds.length > 0) {
        entry.segments = Object.fromEntries(overrideIds.map((id) => [String(id), input.overrides.get(id)!]));
    }
    if (input.by) entry.updatedBy = input.by;
    return entry;
}

/** Timings or overrides whose agenda item is gone (Ablaufplan edited, risk R4). */
export function orphanIds(
    drafts: ReadonlyMap<number, TimingDraft>,
    overrides: ReadonlyMap<number, SegmentOverride>,
    agendaItemIds: ReadonlySet<number>,
): number[] {
    const ids = new Set([...drafts.keys(), ...overrides.keys()]);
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
