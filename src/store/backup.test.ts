import { describe, expect, it } from 'vitest';
import type { RecordingEntry } from '../catalog/types';
import { backupFileName, buildBackup, parseBackup, planBackupImport } from './backup';

const entry = (eventId: number, startSec = 10): RecordingEntry => ({
    version: 1,
    eventId,
    youtubeVideoId: 'aaaaaaaaaaa',
    timings: { '100': { startSec, endSec: 200, gainDb: -2 }, m1: { startSec: 300, endSec: 400, gainDb: 0 } },
    segments: {
        '100': { kind: 'presentation', tags: ['ostern'], without: [21] },
        '101': { title: 'Lobpreis 1', songId: 47 },
    },
    manual: { m1: { title: 'Teil 2', kind: 'song', songId: 47, parentAgendaItemId: 100, tags: ['medley'] } },
    updatedAt: '2026-12-19T10:00:00.000Z',
    updatedBy: { personId: 17, name: 'Bot' },
});

const settings = { version: 1 as const, calendarNames: ['Gottesdienst'], fromDate: '2026-01-01' };

describe('backup', () => {
    it('round-trips through JSON', () => {
        const backup = buildBackup(
            settings,
            [entry(2), entry(1)],
            { host: 'x.church.tools', extensionKey: 'jbox' },
            new Date('2026-12-19T12:00:00Z'),
        );
        expect(backup.recordings.map((value) => value.eventId)).toEqual([1, 2]);
        expect(backupFileName(backup)).toBe('jbox-backup-2026-12-19.json');
        expect(parseBackup(JSON.parse(JSON.stringify(backup)))).toEqual(backup);
    });

    /**
     * Claim: Backups made before the generic name (format "lobpreis-jukebox-backup") still import,
     * and the main focus travels with the settings; an unknown focus is dropped.
     */
    it('reads older backups and keeps the focus', () => {
        const backup = buildBackup({ ...settings, focus: 'sermons' }, [entry(1)], {
            host: 'x',
            extensionKey: 'jukebox',
        });
        const legacy = parseBackup({ ...JSON.parse(JSON.stringify(backup)), format: 'lobpreis-jukebox-backup' });
        expect(legacy.format).toBe('jukebox-backup');
        expect(legacy.settings?.focus).toBe('sermons');
        const odd = parseBackup({
            ...JSON.parse(JSON.stringify(backup)),
            settings: { ...settings, focus: 'podcasts' },
        });
        expect(odd.settings).toEqual(settings);
    });

    /**
     * Claim: The enabled modes travel with the settings; ids this version doesn't know are dropped.
     * Checks: settings after a round trip with both modes, and with an unknown mode added.
     */
    it('keeps the enabled modes', () => {
        const both = { ...settings, focus: 'songs' as const, modes: ['songs' as const, 'sermons' as const] };
        const backup = JSON.parse(
            JSON.stringify(buildBackup(both, [entry(1)], { host: 'x', extensionKey: 'jukebox' })),
        );
        expect(parseBackup(backup).settings).toEqual(both);
        expect(
            parseBackup({ ...backup, settings: { ...both, modes: ['podcasts', 'sermons'] } }).settings?.modes,
        ).toEqual(['sermons']);
    });

    /**
     * Claim: The church's time zone travels with the settings in a backup; a name that is no time zone is dropped.
     * Checks: a backup with timeZone "America/Chicago" parses to settings with that zone, and one with "Mars/Olympus" parses to the settings without a zone.
     */
    it('keeps the time zone of the settings', () => {
        const backup = buildBackup({ ...settings, timeZone: 'America/Chicago' }, [entry(1)], {
            host: 'example.church.tools',
            extensionKey: 'jukebox',
        });
        expect(parseBackup(JSON.parse(JSON.stringify(backup))).settings?.timeZone).toBe('America/Chicago');
        const odd = parseBackup({
            ...JSON.parse(JSON.stringify(backup)),
            settings: { ...settings, timeZone: 'Mars/Olympus' },
        });
        expect(odd.settings).toEqual(settings);
    });

    /**
     * Claim: A service hidden in the Verwaltung stays hidden through a backup; only `true` counts as hidden.
     * Checks: an entry with hidden: true parses with hidden: true; one with hidden: "yes" parses without the field; a plain entry gets no field.
     */
    it('keeps hidden services hidden', () => {
        const backup = buildBackup(settings, [{ ...entry(1), hidden: true }, entry(2)], {
            host: 'example.church.tools',
            extensionKey: 'jukebox',
        });
        const parsed = parseBackup(JSON.parse(JSON.stringify(backup)));
        expect(parsed.recordings[0].hidden).toBe(true);
        expect('hidden' in parsed.recordings[1]).toBe(false);
        const odd = parseBackup({
            ...JSON.parse(JSON.stringify(backup)),
            recordings: [{ ...entry(1), hidden: 'yes' }],
        });
        expect('hidden' in odd.recordings[0]).toBe(false);
    });

    /**
     * Claim: Segments hidden in the editor stay hidden through a backup, both from the Ablauf and added by hand; only `true` counts as hidden.
     * Checks: an entry with hidden: true on item 101 and on m1 parses back unchanged; with hidden: "yes" both parse without the field.
     */
    it('keeps hidden segments hidden', () => {
        const withHidden = (hidden: unknown) => ({
            ...entry(1),
            segments: { '101': { title: 'Lobpreis 1', hidden } },
            manual: { m1: { title: 'Teil 2', kind: 'song', hidden } },
        });
        const backup = buildBackup(settings, [withHidden(true) as RecordingEntry], {
            host: 'example.church.tools',
            extensionKey: 'jukebox',
        });
        expect(parseBackup(JSON.parse(JSON.stringify(backup))).recordings).toEqual([withHidden(true)]);
        const [odd] = parseBackup({
            ...JSON.parse(JSON.stringify(backup)),
            recordings: [withHidden('yes')],
        }).recordings;
        expect(odd.segments!['101']).toEqual({ title: 'Lobpreis 1' });
        expect(odd.manual!.m1).toEqual({ title: 'Teil 2', kind: 'song' });
    });

    it('rejects foreign and broken files with a message', () => {
        expect(() => parseBackup({ foo: 1 })).toThrow(/keine Sicherung/);
        const base = buildBackup(null, [entry(1)], { host: '', extensionKey: '' });
        expect(() => parseBackup({ ...base, version: 2 })).toThrow(/Version 2/);
        const broken = JSON.parse(JSON.stringify(base));
        broken.recordings[0].timings['100'].endSec = 5;
        expect(() => parseBackup(broken)).toThrow(/Ende liegt nicht nach dem Start/);
        const badKind = JSON.parse(JSON.stringify(base));
        badKind.recordings[0].segments['100'].kind = 'karaoke';
        expect(() => parseBackup(badKind)).toThrow(/unbekannte Art/);
        expect(() => parseBackup({ ...base, recordings: [entry(1), entry(1)] })).toThrow(/doppelt/);
        const badManual = JSON.parse(JSON.stringify(base));
        badManual.recordings[0].manual.x1 = { title: 'a', kind: 'song' };
        expect(() => parseBackup(badManual)).toThrow(/kein eigener Abschnitt/);
    });

    it('plans imports: keep fills gaps, replace overwrites, identical entries are skipped', () => {
        const backup = buildBackup(settings, [entry(1), entry(2, 20), entry(3)], { host: '', extensionKey: '' });
        // Same content as entry(3) but with keys in another order, as read from the store.
        const { updatedBy, ...rest } = entry(3);
        const existing = new Map<number, RecordingEntry>([
            [2, entry(2)],
            [3, { updatedBy, ...rest }],
        ]);
        const keep = planBackupImport(backup, existing, settings, 'keep');
        expect(keep.writes.map((write) => [write.entry.eventId, write.replaces])).toEqual([[1, false]]);
        expect([keep.kept, keep.unchanged, keep.settings]).toEqual([1, 1, null]);
        const replace = planBackupImport(backup, existing, null, 'replace');
        expect(replace.writes.map((write) => [write.entry.eventId, write.replaces])).toEqual([
            [1, false],
            [2, true],
        ]);
        expect(replace.settings).toEqual(settings);
    });

    it('leaves the YouTube API key out of the file and keeps the one here on import', () => {
        const withKey = { ...settings, youtubeChannel: '@example', youtubeApiKey: 'secret' };
        const backup = parseBackup(
            JSON.parse(JSON.stringify(buildBackup(withKey, [], { host: '', extensionKey: '' }))),
        );
        expect(backup.settings).toEqual({ ...settings, youtubeChannel: '@example' });
        expect(planBackupImport(backup, new Map(), withKey, 'replace').settings).toBeNull();
        const other = { ...withKey, youtubeChannel: '@old' };
        expect(planBackupImport(backup, new Map(), other, 'replace').settings).toEqual(withKey);
    });
});
