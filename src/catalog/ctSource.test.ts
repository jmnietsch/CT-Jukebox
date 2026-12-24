import { describe, expect, it } from 'vitest';
import { addDays, buildCatalog, type CtApi } from './ctSource';
import { agenda, event, songs } from './fixtures/ct';

function fakeApi(): CtApi & { calls: Array<[string, unknown]> } {
    const calls: Array<[string, unknown]> = [];
    return {
        calls,
        async get<T>(uri: string, params?: Record<string, unknown>) {
            calls.push([uri, params]);
            if (uri === '/services')
                return [
                    { id: 7, name: 'Musik' },
                    { id: 3, name: 'Technik' },
                ] as T;
            if (uri === '/events/2064/agenda') return agenda as T;
            if (uri === '/events') {
                if (params?.from !== '2026-11-01') return [] as T;
                return [
                    event,
                    { ...event, id: 2070, startDate: '2026-11-22T09:00:00Z', eventServices: [] },
                    { ...event, id: 2071, calendar: { domainIdentifier: '5' } },
                    { ...event, id: 2072, isCanceled: true },
                ] as T;
            }
            if (uri === '/events/2070/agenda')
                throw Object.assign(new Error('Not found'), { response: { status: 404 } });
            throw new Error(`unexpected ${uri}`);
        },
        async getAllPages<T>(uri: string, params?: Record<string, unknown>) {
            calls.push([uri, params]);
            if (uri === '/songs') return songs as T[];
            throw new Error(`unexpected ${uri}`);
        },
    };
}

describe('buildCatalog', () => {
    it('builds services from the chosen calendar and reports events without agenda', async () => {
        const api = fakeApi();
        const result = await buildCatalog(
            api,
            { from: '2026-11-01', until: '2026-12-31', calendarIds: ['2'] },
            (eventId) =>
                eventId === 2064
                    ? { version: 1, eventId, youtubeVideoId: 'testVideo01', timings: {}, updatedAt: '' }
                    : null,
        );
        expect(result.services.map((service) => service.eventId)).toEqual([2064]);
        expect(result.services[0].youtubeVideoId).toBe('testVideo01');
        expect(result.services[0].team.map((person) => person.firstName)).toEqual(['Anna', 'Miriam']);
        expect(result.withoutAgenda.map((entry) => entry.id)).toEqual([2070]);
        expect(api.calls.filter(([uri]) => uri === '/events')).toEqual([
            ['/events', { from: '2026-11-01', to: '2026-12-31', include: 'eventServices', limit: 100 }],
            ['/events', { from: '2026-12-31', to: '2027-01-01', include: 'eventServices', limit: 100 }],
        ]);
        expect(api.calls).toContainEqual(['/songs', { ids: [47, 65] }]);
    });

    it('takes over older Ablaufpläne and songs from a snapshot and reads recent ones again', async () => {
        const first = await buildCatalog(
            fakeApi(),
            { from: '2026-11-01', until: '2026-12-31', calendarIds: ['2'] },
            () => null,
        );
        expect(Object.keys(first.snapshot.agendas).sort()).toEqual(['2064', '2070']);
        expect(first.snapshot.agendas['2070']).toBeNull();
        expect(Object.keys(first.snapshot.songs).sort()).toEqual(['47', '65']);

        // Everything is older than refreshFrom: nothing but the event list and Dienste is asked.
        const api = fakeApi();
        const reused = await buildCatalog(
            api,
            {
                from: '2026-11-01',
                until: '2026-12-31',
                calendarIds: Promise.resolve(['2']),
                reuse: { snapshot: first.snapshot, refreshFrom: '2026-12-01' },
            },
            () => null,
        );
        expect(api.calls.map(([uri]) => uri).filter((uri) => uri !== '/events' && uri !== '/services')).toEqual([]);
        const stamp = (services: typeof reused.services) => services.map(({ publishedAt: _at, ...rest }) => rest);
        expect(stamp(reused.services)).toEqual(stamp(first.services));
        expect(reused.withoutAgenda.map((entry) => entry.id)).toEqual([2070]);
        expect(reused.snapshot).toEqual(first.snapshot);

        // Services on or after refreshFrom are read again, with their songs.
        const recent = fakeApi();
        await buildCatalog(
            recent,
            {
                from: '2026-11-01',
                until: '2026-12-31',
                calendarIds: ['2'],
                reuse: { snapshot: first.snapshot, refreshFrom: '2026-11-20' },
            },
            () => null,
        );
        const asked = recent.calls.map(([uri]) => uri).filter((uri) => uri.endsWith('/agenda'));
        expect(asked).toEqual(['/events/2070/agenda']);
    });

    it('adds days across month and year ends', () => {
        expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
        expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    });
});
