/**
 * The KV-store test: find module -> get/create category "spike" -> read counter -> write counter+1.
 * Every step is recorded so the page can show exactly where permissions stop a user.
 *
 * Endpoints are those of the README of churchtools/extension-boilerplate; ChurchTools' OpenAPI
 * spec doesn't list them.
 */
import { defaultCounter, incrementCounter, parseCounter, type TestCounter } from './counter';
import { describeError, type ErrorInfo } from './errors';

export interface KvClient {
    get<T>(uri: string): Promise<T>;
    post<T>(uri: string, data: object): Promise<T>;
    put<T>(uri: string, data: object): Promise<T>;
}

export interface KvStep {
    label: string;
    request: string;
    ok: boolean;
    detail: string;
    error?: ErrorInfo;
}

export interface KvResult {
    steps: KvStep[];
    moduleId: number | null;
    categoryId: number | null;
    before: TestCounter | null;
    after: TestCounter | null;
    canRead: boolean;
    canWrite: boolean;
}

interface ModuleLike {
    id: number;
    shorty: string;
    name?: string;
}
interface CategoryLike {
    id: number;
    shorty: string;
}
interface ValueLike {
    id: number;
    dataCategoryId: number;
    value: string | null;
}

export const TEST_CATEGORY = 'spike';

export async function runKvFlow(
    client: KvClient,
    extensionKey: string,
    userLabel: string,
    options: { write: boolean } = { write: true },
): Promise<KvResult> {
    const result: KvResult = {
        steps: [],
        moduleId: null,
        categoryId: null,
        before: null,
        after: null,
        canRead: false,
        canWrite: false,
    };

    async function step<T>(label: string, request: string, run: () => Promise<T>, ok: (v: T) => string) {
        try {
            const value = await run();
            result.steps.push({ label, request, ok: true, detail: ok(value) });
            return value;
        } catch (error) {
            const info = describeError(error);
            result.steps.push({
                label,
                request,
                ok: false,
                detail: `${info.status ?? '–'} ${info.hint} ${info.message}`.trim(),
                error: info,
            });
            return undefined;
        }
    }

    // 1. Module: by key first (cheap), then the list (what the boilerplate's getModule() does).
    const byKey = await step(
        'Modul per Schlüssel',
        `GET /custommodules/${extensionKey}`,
        () => client.get<ModuleLike>(`/custommodules/${encodeURIComponent(extensionKey)}`),
        (m) => `id=${m?.id} shorty=${m?.shorty}`,
    );
    const list = await step(
        'Modulliste',
        'GET /custommodules',
        () => client.get<ModuleLike[]>('/custommodules'),
        (l) => `${Array.isArray(l) ? l.length : '?'} Module sichtbar`,
    );
    const module =
        (byKey && typeof byKey.id === 'number' ? byKey : undefined) ??
        (Array.isArray(list) ? list.find((m) => m.shorty === extensionKey) : undefined);
    if (!module) {
        result.steps.push({
            label: 'Modul gefunden?',
            request: '',
            ok: false,
            detail: `Kein Modul mit shorty="${extensionKey}". VITE_KEY prüfen.`,
        });
        return result;
    }
    result.moduleId = module.id;
    const base = `/custommodules/${module.id}/customdatacategories`;

    // 2. Category.
    const categories = await step(
        'Kategorien lesen',
        `GET ${base}`,
        () => client.get<CategoryLike[]>(base),
        (c) => `${c.length} Kategorien: ${c.map((x) => x.shorty).join(', ') || '(keine)'}`,
    );
    if (!categories) return result; // can't tell whether "spike" exists, so don't create a duplicate
    let category = categories.find((c) => c.shorty === TEST_CATEGORY);
    if (!category && options.write) {
        category = await step(
            'Kategorie anlegen',
            `POST ${base}`,
            () =>
                client.post<CategoryLike>(base, {
                    customModuleId: module.id,
                    name: 'Diagnose',
                    shorty: TEST_CATEGORY,
                    description: 'Speichertest der Diagnoseseite (kann gelöscht werden)',
                    data: '{}',
                }),
            (c) => `id=${c.id}`,
        );
    }
    if (!category) return result;
    result.categoryId = category.id;
    const valuesUri = `${base}/${category.id}/customdatavalues`;

    // 3. Read.
    const values = await step(
        'Werte lesen',
        `GET ${valuesUri}`,
        () => client.get<ValueLike[]>(valuesUri),
        (v) => `${v.length} Werte`,
    );
    if (!values) return result;
    result.canRead = true;
    const existing = values.find((v) => parseCounter(v.value) !== null);
    result.before = existing ? parseCounter(existing.value) : null;
    if (!options.write) return result;

    // 4. Write.
    const next = incrementCounter(result.before ?? defaultCounter(), userLabel);
    const payload = { dataCategoryId: category.id, value: JSON.stringify(next) };
    if (existing) {
        await step(
            'Wert aktualisieren',
            `PUT ${valuesUri}/${existing.id}`,
            () => client.put<unknown>(`${valuesUri}/${existing.id}`, payload),
            () => `counter=${next.counter}`,
        );
    } else {
        await step(
            'Wert anlegen',
            `POST ${valuesUri}`,
            () => client.post<unknown>(valuesUri, payload),
            () => `counter=${next.counter}`,
        );
    }
    // A PUT may answer with an empty body, so judge by the step, not the return value.
    result.canWrite = result.steps[result.steps.length - 1].ok;
    if (result.canWrite) result.after = next;
    return result;
}
