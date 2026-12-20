/**
 * Test doubles shared by the page tests. Not part of the build (only *.test.ts import it).
 *
 * - fakeKv(): an in-memory stand-in for ChurchTools' /custommodules API (the extension's KV
 *   store), with one module already installed under the given key.
 * - fakeCtApi(): a route table for the read-only ChurchTools calls (events, agendas, songs, ...).
 *   Unknown routes throw, so a test notices when a page starts calling something new.
 */
import type { CtApi } from '../catalog/ctSource';
import type { KvClient } from '../store/kv';

export interface FakeKv {
    client: KvClient;
    /** Every call as "METHOD uri", in order. */
    calls: string[];
    /** Category shorty -> parsed JSON of each stored value. */
    dump(): Record<string, unknown[]>;
    /** Puts a value into a category directly (as if another editor or an earlier run wrote it). */
    seed(shorty: string, value: unknown): void;
    /** Makes the next write fail with this error (once). */
    failNextWrite(error: Error): void;
}

export function fakeKv(extensionKey = 'lobpreis-jukebox', moduleId = 4): FakeKv {
    const modules = [{ id: moduleId, shorty: extensionKey, name: 'Lobpreis-Jukebox' }];
    const categories: Array<{ id: number; shorty: string; name: string }> = [];
    const values = new Map<number, Array<{ id: number; dataCategoryId: number; value: string }>>();
    const calls: string[] = [];
    let nextId = 100;
    let pendingFailure: Error | null = null;
    const base = `/custommodules/${moduleId}/customdatacategories`;

    function category(shorty: string) {
        let found = categories.find((c) => c.shorty === shorty);
        if (!found) {
            found = { id: nextId++, shorty, name: shorty };
            categories.push(found);
        }
        return found;
    }
    function failIfPending() {
        if (pendingFailure) {
            const error = pendingFailure;
            pendingFailure = null;
            throw error;
        }
    }

    const client: KvClient = {
        async get<T>(uri: string) {
            calls.push(`GET ${uri}`);
            if (uri === '/custommodules') return modules as T;
            if (uri === base) return categories as T;
            const match = /customdatacategories\/(\d+)\/customdatavalues$/.exec(uri);
            if (match) return (values.get(Number(match[1])) ?? []) as T;
            throw new Error(`fakeKv: unexpected GET ${uri}`);
        },
        async post<T>(uri: string, body?: Record<string, unknown>) {
            calls.push(`POST ${uri}`);
            failIfPending();
            if (uri === base) {
                const created = category(String(body!.shorty));
                return created as T;
            }
            const match = /customdatacategories\/(\d+)\/customdatavalues$/.exec(uri);
            if (!match) throw new Error(`fakeKv: unexpected POST ${uri}`);
            const categoryId = Number(match[1]);
            const value = { id: nextId++, dataCategoryId: categoryId, value: String(body!.value) };
            values.set(categoryId, [...(values.get(categoryId) ?? []), value]);
            return value as T;
        },
        async put<T>(uri: string, body: Record<string, unknown>) {
            calls.push(`PUT ${uri}`);
            failIfPending();
            const match = /customdatacategories\/(\d+)\/customdatavalues\/(\d+)$/.exec(uri);
            if (!match) throw new Error(`fakeKv: unexpected PUT ${uri}`);
            const entry = values.get(Number(match[1]))?.find((e) => e.id === Number(match[2]));
            if (!entry) throw new Error(`fakeKv: no value ${uri}`);
            entry.value = String(body.value);
            return entry as T;
        },
        async deleteApi<T>(uri: string) {
            calls.push(`DELETE ${uri}`);
            failIfPending();
            const match = /customdatacategories\/(\d+)\/customdatavalues\/(\d+)$/.exec(uri);
            if (!match) throw new Error(`fakeKv: unexpected DELETE ${uri}`);
            const categoryId = Number(match[1]);
            values.set(
                categoryId,
                (values.get(categoryId) ?? []).filter((e) => e.id !== Number(match[2])),
            );
            return {} as T;
        },
    };

    return {
        client,
        calls,
        dump() {
            const out: Record<string, unknown[]> = {};
            for (const c of categories) out[c.shorty] = (values.get(c.id) ?? []).map((v) => JSON.parse(v.value));
            return out;
        },
        seed(shorty, value) {
            const c = category(shorty);
            const entry = { id: nextId++, dataCategoryId: c.id, value: JSON.stringify(value) };
            values.set(c.id, [...(values.get(c.id) ?? []), entry]);
        },
        failNextWrite(error) {
            pendingFailure = error;
        },
    };
}

export type Route = (params: Record<string, unknown> | undefined) => unknown;

export interface FakeCtApi extends CtApi {
    calls: Array<{ uri: string; params?: Record<string, unknown> }>;
}

/**
 * ChurchTools API double. `routes` maps an exact uri to a value or a function of the query
 * params; a function may throw to simulate an HTTP error (see httpError).
 */
export function fakeCtApi(routes: Record<string, unknown | Route>): FakeCtApi {
    const calls: FakeCtApi['calls'] = [];
    function answer(uri: string, params?: Record<string, unknown>) {
        calls.push({ uri, params });
        if (!(uri in routes)) throw new Error(`fakeCtApi: unexpected call ${uri}`);
        const route = routes[uri];
        return typeof route === 'function' ? (route as Route)(params) : structuredClone(route);
    }
    return {
        calls,
        async get<T>(uri: string, params?: Record<string, unknown>) {
            return answer(uri, params) as T;
        },
        async getAllPages<T>(uri: string, params?: Record<string, unknown>) {
            return answer(uri, params) as T[];
        },
    };
}

/** An error shaped like the ChurchTools client's HTTP errors. */
export function httpError(status: number, message = `HTTP ${status}`): Error {
    return Object.assign(new Error(message), { response: { status } });
}

/** Lets pending promises and their DOM updates run. */
export async function flush(times = 5): Promise<void> {
    for (let i = 0; i < times; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
