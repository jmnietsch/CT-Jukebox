import { describe, expect, it } from 'vitest';
import { runKvFlow, type KvClient } from './kvFlow';

type Handler = (uri: string, data?: object) => unknown;

function fakeClient(routes: Record<string, Handler>): KvClient & { calls: string[] } {
    const calls: string[] = [];
    const call = async (method: string, uri: string, data?: object) => {
        calls.push(`${method} ${uri}`);
        const handler = routes[`${method} ${uri}`];
        if (!handler) throw { response: { status: 404 }, message: 'not found' };
        return handler(uri, data);
    };
    return {
        calls,
        get: (uri) => call('GET', uri) as never,
        post: (uri, data) => call('POST', uri, data) as never,
        put: (uri, data) => call('PUT', uri, data) as never,
    };
}

const forbidden = () => {
    throw { response: { status: 403, data: { message: 'Forbidden' } } };
};

describe('runKvFlow', () => {
    it('creates the category and the first value', async () => {
        let posted: object | undefined;
        const client = fakeClient({
            'GET /custommodules/lobpreis': () => ({ id: 7, shorty: 'lobpreis' }),
            'GET /custommodules': () => [{ id: 7, shorty: 'lobpreis' }],
            'GET /custommodules/7/customdatacategories': () => [],
            'POST /custommodules/7/customdatacategories': () => ({ id: 3, shorty: 'spike' }),
            'GET /custommodules/7/customdatacategories/3/customdatavalues': () => [],
            'POST /custommodules/7/customdatacategories/3/customdatavalues': (_u, d) => {
                posted = d;
                return { id: 1 };
            },
        });
        const r = await runKvFlow(client, 'lobpreis', 'Tester');
        expect(r).toMatchObject({ moduleId: 7, categoryId: 3, canRead: true, canWrite: true, before: null });
        expect(r.after?.counter).toBe(1);
        expect(posted).toMatchObject({ dataCategoryId: 3 });
        expect(JSON.parse((posted as { value: string }).value).counter).toBe(1);
    });

    it('updates an existing value with PUT', async () => {
        const client = fakeClient({
            'GET /custommodules/lobpreis': () => ({ id: 7, shorty: 'lobpreis' }),
            'GET /custommodules': () => [],
            'GET /custommodules/7/customdatacategories': () => [{ id: 3, shorty: 'spike' }],
            'GET /custommodules/7/customdatacategories/3/customdatavalues': () => [
                { id: 9, dataCategoryId: 3, value: '{"kind":"spike-counter","counter":41}' },
            ],
            'PUT /custommodules/7/customdatacategories/3/customdatavalues/9': () => undefined,
        });
        const r = await runKvFlow(client, 'lobpreis', 'Tester');
        expect(r.before?.counter).toBe(41);
        expect(r.after?.counter).toBe(42);
        expect(r.canWrite).toBe(true);
    });

    it('falls back to the module list when lookup by key fails', async () => {
        const client = fakeClient({
            'GET /custommodules': () => [{ id: 8, shorty: 'lobpreis' }],
            'GET /custommodules/8/customdatacategories': forbidden,
        });
        const r = await runKvFlow(client, 'lobpreis', 'Tester');
        expect(r.moduleId).toBe(8);
        expect(r.canRead).toBe(false);
        const last = r.steps[r.steps.length - 1];
        expect(last.ok).toBe(false);
        expect(last.error?.status).toBe(403);
    });

    it('reports read-only access when the write is forbidden', async () => {
        const client = fakeClient({
            'GET /custommodules/lobpreis': () => ({ id: 7, shorty: 'lobpreis' }),
            'GET /custommodules': forbidden,
            'GET /custommodules/7/customdatacategories': () => [{ id: 3, shorty: 'spike' }],
            'GET /custommodules/7/customdatacategories/3/customdatavalues': () => [],
            'POST /custommodules/7/customdatacategories/3/customdatavalues': forbidden,
        });
        const r = await runKvFlow(client, 'lobpreis', 'Tester');
        expect(r.canRead).toBe(true);
        expect(r.canWrite).toBe(false);
        expect(r.after).toBeNull();
    });

    it('stops with a clear step when the module is missing', async () => {
        const client = fakeClient({ 'GET /custommodules': () => [] });
        const r = await runKvFlow(client, 'lobpreis', 'Tester');
        expect(r.moduleId).toBeNull();
        expect(r.steps[r.steps.length - 1].detail).toMatch(/VITE_KEY/);
    });

    it('does not write in read-only mode', async () => {
        const client = fakeClient({
            'GET /custommodules/lobpreis': () => ({ id: 7, shorty: 'lobpreis' }),
            'GET /custommodules': () => [],
            'GET /custommodules/7/customdatacategories': () => [],
        });
        const r = await runKvFlow(client, 'lobpreis', 'Tester', { write: false });
        expect(client.calls.some((c) => c.startsWith('POST'))).toBe(false);
        expect(r.categoryId).toBeNull();
    });
});
