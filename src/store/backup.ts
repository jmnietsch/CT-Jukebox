import {
    isSegmentKind,
    MANUAL_KEY,
    type ManualSegment,
    type RecordingEntry,
    type SegmentOverride,
    type SegmentTiming,
} from '../catalog/types';
import { isTimeZone } from '../catalog/build';
import { normalizeGainDb } from '../jukebox/lib/gain';
import { isModeId, MODE_IDS } from '../modes';
import type { JukeboxSettings } from './settings';
import { t } from '../i18n/i18n';

/*
 * Export and import of everything the extension owns and ChurchTools can't rebuild:
 * the recording, timings, kinds and tags per service, and the settings. The catalog is not
 * in the file, because "Katalog veröffentlichen" rebuilds it from these and ChurchTools.
 *
 * Why: extensions are a prototype at ChurchTools (risk R1). If an update breaks the
 * extension or it has to be reinstalled, its key-value store may be lost. With a backup the
 * admin installs the extension again, imports the file and publishes.
 */

export const BACKUP_FORMAT = 'jukebox-backup';
/** Backups from before the extension got its generic name; still imported. */
const LEGACY_BACKUP_FORMATS: readonly string[] = ['lobpreis-jukebox-backup'];
export const BACKUP_VERSION = 1;

export interface JukeboxBackup {
    format: typeof BACKUP_FORMAT;
    version: typeof BACKUP_VERSION;
    exportedAt: string;
    /** Where it came from, for the admin's information only. */
    source: { host: string; extensionKey: string };
    settings: JukeboxSettings | null;
    recordings: RecordingEntry[];
}

export function buildBackup(
    settings: JukeboxSettings | null,
    recordings: Iterable<RecordingEntry>,
    source: JukeboxBackup['source'],
    now: Date = new Date(),
): JukeboxBackup {
    return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: now.toISOString(),
        source,
        settings: withoutApiKey(settings),
        recordings: [...recordings].sort((a, b) => a.eventId - b.eventId),
    };
}

/** The YouTube API key stays out of files that get passed around. */
function withoutApiKey(settings: JukeboxSettings | null): JukeboxSettings | null {
    if (!settings) return null;
    const { youtubeApiKey: _dropped, ...rest } = settings;
    return rest;
}

/** File name like jukebox-backup-2026-12-19.json (named after the extension key). */
export function backupFileName(backup: JukeboxBackup): string {
    const key = /^[a-z0-9-]+$/.test(backup.source.extensionKey) ? backup.source.extensionKey : 'jukebox';
    return `${key}-backup-${backup.exportedAt.slice(0, 10)}.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
    throw new Error(t('Sicherung ungültig: {reason}', { reason: message }));
}

function parseTiming(value: unknown, path: string): SegmentTiming {
    if (!isRecord(value)) fail(t('{path} ist kein Objekt', { path }));
    const { startSec, endSec, youtubeVideoId } = value;
    if (
        typeof startSec !== 'number' ||
        typeof endSec !== 'number' ||
        !Number.isFinite(startSec) ||
        !Number.isFinite(endSec)
    ) {
        fail(t('{path}: Start/Ende fehlen', { path }));
    }
    if (startSec < 0 || endSec <= startSec) fail(t('{path}: Ende liegt nicht nach dem Start', { path }));
    const timing: SegmentTiming = { startSec, endSec, gainDb: normalizeGainDb(value.gainDb) };
    if (youtubeVideoId !== undefined && youtubeVideoId !== null) {
        if (typeof youtubeVideoId !== 'string' || !youtubeVideoId) fail(t('{path}: Video-ID ungültig', { path }));
        timing.youtubeVideoId = youtubeVideoId;
    }
    return timing;
}

function parseOverride(value: unknown, path: string): SegmentOverride {
    if (!isRecord(value)) fail(t('{path} ist kein Objekt', { path }));
    const override: SegmentOverride = {};
    if (value.kind !== undefined) {
        if (value.kind !== 'none' && !isSegmentKind(value.kind))
            fail(t('{path}: unbekannte Art „{kind}“', { path, kind: String(value.kind) }));
        override.kind = value.kind;
    }
    if (value.tags !== undefined) {
        if (!Array.isArray(value.tags) || !value.tags.every((tag) => typeof tag === 'string'))
            fail(t('{path}: Tags ungültig', { path }));
        override.tags = value.tags as string[];
    }
    if (value.without !== undefined) override.without = parsePersonIds(value.without, path);
    if (value.hidden === true) override.hidden = true;
    if (typeof value.title === 'string' && value.title.trim()) override.title = value.title.trim();
    if (value.songId !== undefined) {
        if (typeof value.songId !== 'number' || !Number.isSafeInteger(value.songId) || value.songId <= 0) {
            fail(t('{path}: {field} ungültig', { path, field: 'songId' }));
        }
        override.songId = value.songId;
    }
    return override;
}

function parsePersonIds(value: unknown, path: string): number[] {
    if (!Array.isArray(value) || !value.every((id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)) {
        fail(t('{path}: Personen-IDs ungültig', { path }));
    }
    return value as number[];
}

function parseManual(value: unknown, path: string): ManualSegment {
    if (!isRecord(value)) fail(t('{path} ist kein Objekt', { path }));
    if (typeof value.title !== 'string') fail(t('{path}: Titel fehlt', { path }));
    if (!isSegmentKind(value.kind)) fail(t('{path}: unbekannte Art „{kind}“', { path, kind: String(value.kind) }));
    const manual: ManualSegment = { title: value.title, kind: value.kind };
    for (const field of ['songId', 'parentAgendaItemId'] as const) {
        const id = value[field];
        if (id === undefined) continue;
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
            fail(t('{path}: {field} ungültig', { path, field }));
        manual[field] = id;
    }
    if (value.tags !== undefined) {
        if (!Array.isArray(value.tags) || !value.tags.every((tag) => typeof tag === 'string'))
            fail(t('{path}: Tags ungültig', { path }));
        manual.tags = value.tags as string[];
    }
    if (value.without !== undefined) manual.without = parsePersonIds(value.without, path);
    if (value.hidden === true) manual.hidden = true;
    return manual;
}

function parseRecording(value: unknown, index: number): RecordingEntry {
    const path = `recordings[${index}]`;
    if (!isRecord(value)) fail(t('{path} ist kein Objekt', { path }));
    const eventId = value.eventId;
    if (typeof eventId !== 'number' || !Number.isSafeInteger(eventId) || eventId <= 0)
        fail(t('{path}: eventId fehlt', { path }));
    const videoId = value.youtubeVideoId;
    if (videoId !== null && videoId !== undefined && (typeof videoId !== 'string' || !videoId)) {
        fail(t('{path}: youtubeVideoId ungültig', { path }));
    }
    if (!isRecord(value.timings)) fail(t('{path}: timings fehlen', { path }));
    const timings: Record<string, SegmentTiming> = {};
    for (const [key, timing] of Object.entries(value.timings)) {
        if (!/^\d+$/.test(key) && !MANUAL_KEY.test(key))
            fail(t('{path}: Schlüssel „{key}“ ist keine Abschnitts-ID', { path, key }));
        timings[key] = parseTiming(timing, `${path}.timings.${key}`);
    }
    const entry: RecordingEntry = {
        version: 1,
        eventId,
        youtubeVideoId: (videoId as string | null | undefined) ?? null,
        timings,
        updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
    };
    if (value.segments !== undefined) {
        if (!isRecord(value.segments)) fail(t('{path}: segments ist kein Objekt', { path }));
        entry.segments = {};
        for (const [key, override] of Object.entries(value.segments)) {
            if (!/^\d+$/.test(key)) fail(t('{path}: Schlüssel „{key}“ ist keine Ablaufpunkt-ID', { path, key }));
            entry.segments[key] = parseOverride(override, `${path}.segments.${key}`);
        }
    }
    if (value.manual !== undefined) {
        if (!isRecord(value.manual)) fail(t('{path}: manual ist kein Objekt', { path }));
        entry.manual = {};
        for (const [key, manual] of Object.entries(value.manual)) {
            if (!MANUAL_KEY.test(key)) fail(t('{path}: Schlüssel „{key}“ ist kein eigener Abschnitt', { path, key }));
            entry.manual[key] = parseManual(manual, `${path}.manual.${key}`);
        }
    }
    const by = value.updatedBy;
    if (isRecord(by) && typeof by.personId === 'number' && typeof by.name === 'string') {
        entry.updatedBy = { personId: by.personId, name: by.name };
    }
    if (typeof value.videoTitle === 'string' && value.videoTitle.trim()) entry.videoTitle = value.videoTitle.trim();
    if (value.hidden === true) entry.hidden = true;
    return entry;
}

function parseSettings(value: unknown): JukeboxSettings | null {
    if (value === null || value === undefined) return null;
    if (!isRecord(value)) fail(t('settings ist kein Objekt'));
    const { calendarNames, fromDate, youtubeChannel, focus, modes, musicServices, sermonServices, timeZone } = value;
    const names = (list: unknown) =>
        Array.isArray(list) && list.length > 0 && list.every((name) => typeof name === 'string' && name.trim())
            ? (list as string[])
            : null;
    const knownModes = Array.isArray(modes) ? MODE_IDS.filter((id) => modes.includes(id)) : [];
    if (!Array.isArray(calendarNames) || !calendarNames.every((name) => typeof name === 'string')) {
        fail(t('settings.calendarNames ungültig'));
    }
    if (typeof fromDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) fail(t('settings.fromDate ungültig'));
    return {
        version: 1,
        calendarNames: calendarNames as string[],
        fromDate,
        ...(typeof youtubeChannel === 'string' && youtubeChannel ? { youtubeChannel } : {}),
        ...(isModeId(focus) ? { focus } : {}),
        ...(knownModes.length ? { modes: knownModes } : {}),
        ...(names(musicServices) ? { musicServices: names(musicServices)! } : {}),
        ...(names(sermonServices) ? { sermonServices: names(sermonServices)! } : {}),
        ...(isTimeZone(timeZone) ? { timeZone } : {}),
    };
}

/** Validates a parsed backup file. Throws a German message the admin can act on. */
export function parseBackup(value: unknown): JukeboxBackup {
    if (
        !isRecord(value) ||
        !(value.format === BACKUP_FORMAT || LEGACY_BACKUP_FORMATS.includes(value.format as string))
    ) {
        fail(t('das ist keine Sicherung dieser Erweiterung'));
    }
    if (value.version !== BACKUP_VERSION) {
        fail(
            t('Version {version} wird nicht unterstützt (erwartet {expected})', {
                version: String(value.version),
                expected: BACKUP_VERSION,
            }),
        );
    }
    if (!Array.isArray(value.recordings)) fail(t('recordings fehlt'));
    const recordings = value.recordings.map(parseRecording);
    const seen = new Set<number>();
    for (const entry of recordings) {
        if (seen.has(entry.eventId)) fail(t('Gottesdienst {id} kommt doppelt vor', { id: entry.eventId }));
        seen.add(entry.eventId);
    }
    const source = isRecord(value.source) ? value.source : {};
    return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : '',
        source: {
            host: typeof source.host === 'string' ? source.host : '',
            extensionKey: typeof source.extensionKey === 'string' ? source.extensionKey : '',
        },
        settings: parseSettings(value.settings),
        recordings,
    };
}

/** Compares two entries regardless of key order and of fields the format doesn't know. */
function sameRecording(a: RecordingEntry, b: RecordingEntry): boolean {
    try {
        return JSON.stringify(parseRecording(a, 0)) === JSON.stringify(parseRecording(b, 0));
    } catch {
        return false;
    }
}

export type ImportMode = 'keep' | 'replace';

export interface BackupImportPlan {
    /** Entries to write; `replaces` = an entry for this service exists already. */
    writes: Array<{ entry: RecordingEntry; replaces: boolean }>;
    /** Services in the file that exist here and are kept (mode "keep"). */
    kept: number;
    /** Services in the file whose data here is identical. */
    unchanged: number;
    /** Settings to write, or null to leave them. */
    settings: JukeboxSettings | null;
}

/**
 * What an import would change. "keep": only services that have no entry here yet (safe on a
 * running install). "replace": the file wins for every service it holds; services not in
 * the file are never touched. Settings are taken from the file only if there are none here
 * or in "replace" mode.
 */
export function planBackupImport(
    backup: JukeboxBackup,
    existing: ReadonlyMap<number, RecordingEntry>,
    existingSettings: JukeboxSettings | null,
    mode: ImportMode,
): BackupImportPlan {
    const plan: BackupImportPlan = { writes: [], kept: 0, unchanged: 0, settings: null };
    for (const entry of backup.recordings) {
        const current = existing.get(entry.eventId);
        if (!current) plan.writes.push({ entry, replaces: false });
        else if (sameRecording(current, entry)) plan.unchanged += 1;
        else if (mode === 'replace') plan.writes.push({ entry, replaces: true });
        else plan.kept += 1;
    }
    if (backup.settings && (!existingSettings || mode === 'replace')) {
        // A key entered here survives the import (backups never carry one).
        const key = existingSettings?.youtubeApiKey;
        const incoming: JukeboxSettings = key ? { ...backup.settings, youtubeApiKey: key } : backup.settings;
        if (JSON.stringify(incoming) !== JSON.stringify(existingSettings)) plan.settings = incoming;
    }
    return plan;
}
