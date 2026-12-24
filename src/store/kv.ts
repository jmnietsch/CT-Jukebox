/**
 * Thin access to the extension's key-value store (custom module data), with the ChurchTools
 * client injected so it can be tested with a fake. All KV access goes through here (risk R1:
 * the /custommodules API may change while extensions are a prototype at ChurchTools).
 *
 * Values have no key of their own, so each JSON value carries the id it belongs to
 * (e.g. `eventId`) and lookups read the whole category.
 */
import { setAppName } from '../utils/appName';
import { t } from '../i18n/i18n';

export interface KvClient {
    get<T>(uri: string, params?: Record<string, unknown>): Promise<T>;
    post<T>(uri: string, body?: Record<string, unknown>): Promise<T>;
    put<T>(uri: string, body: Record<string, unknown>): Promise<T>;
    deleteApi<T>(uri: string): Promise<T>;
}

interface ModuleDto {
    id: number;
    shorty: string;
    /** The name the ChurchTools admin gave the extension (shown in the top menu). */
    name?: string | null;
}

interface CategoryDto {
    id: number;
    shorty: string;
}

interface ValueDto {
    id: number;
    value: string | null;
}

export interface StoredValue<T> {
    valueId: number;
    data: T;
}

/** Thrown when the extension's module doesn't exist (not installed under this key). */
export class ModuleNotFoundError extends Error {
    readonly key: string;

    constructor(key: string) {
        super(t('Die Erweiterung „{key}“ ist in ChurchTools nicht installiert.', { key }));
        this.key = key;
    }
}

/** Value limit of the API (CustomModuleDataValueCreate.value maxLength). */
export const MAX_VALUE_LENGTH = 10000;

export const CATEGORIES = {
    catalog: { name: 'Katalog', description: 'Veröffentlichte Gottesdienste und Lieder (für alle Hörer)' },
    recordings: { name: 'Aufnahmen', description: 'Video und Zeitmarken je Gottesdienst (nur Jukebox-Admins)' },
    settings: { name: 'Einstellungen', description: 'Kalender und Zeitraum des Katalogs (nur Jukebox-Admins)' },
} as const;

export type CategoryShorty = keyof typeof CATEGORIES;

export class KvStore {
    private categories: Map<string, number> | null = null;
    private categoriesLoading: Promise<Map<string, number>> | null = null;
    private readonly client: KvClient;
    readonly moduleId: number;
    /** The extension's name in ChurchTools, or null if it has none. */
    readonly moduleName: string | null;

    private constructor(client: KvClient, moduleId: number, moduleName: string | null) {
        this.client = client;
        this.moduleId = moduleId;
        this.moduleName = moduleName;
    }

    static async open(client: KvClient, key: string): Promise<KvStore> {
        const modules = await client.get<ModuleDto[]>('/custommodules');
        const module = modules.find((entry) => entry.shorty === key);
        if (!module) throw new ModuleNotFoundError(key);
        const name = typeof module.name === 'string' && module.name.trim() ? module.name.trim() : null;
        // Every view opens the store first, so this is where the shown name follows ChurchTools.
        setAppName(name);
        return new KvStore(client, module.id, name);
    }

    private base(): string {
        return `/custommodules/${this.moduleId}/customdatacategories`;
    }

    private async categoryMap(): Promise<Map<string, number>> {
        if (this.categories) return this.categories;
        // One request also when several categories are read at the same time.
        this.categoriesLoading ??= this.client
            .get<CategoryDto[]>(this.base())
            .then((list) => (this.categories = new Map(list.map((category) => [category.shorty, category.id]))))
            .finally(() => (this.categoriesLoading = null));
        return this.categoriesLoading;
    }

    /** The category's id, or null if it doesn't exist (and `create` isn't set). */
    async categoryId(shorty: CategoryShorty, create = false): Promise<number | null> {
        const cached = this.categories !== null;
        let map = await this.categoryMap();
        let existing = map.get(shorty);
        if (existing === undefined && cached) {
            // The list was cached earlier; another editor may have created the category since
            // (fresh install). Re-read it once, so a conflict check sees their entries and no
            // second category with the same shorty is created.
            this.categories = null;
            map = await this.categoryMap();
            existing = map.get(shorty);
        }
        if (existing !== undefined) return existing;
        if (!create) return null;
        const created = await this.client.post<CategoryDto>(this.base(), {
            customModuleId: this.moduleId,
            shorty,
            // Shown in ChurchTools' permissions; in the language of whoever creates them.
            name: t(CATEGORIES[shorty].name),
            description: t(CATEGORIES[shorty].description),
        });
        map.set(shorty, created.id);
        return created.id;
    }

    /** All values of a category; values that aren't valid JSON are skipped. Missing category = empty. */
    async list<T>(shorty: CategoryShorty): Promise<StoredValue<T>[]> {
        const categoryId = await this.categoryId(shorty);
        if (categoryId === null) return [];
        const values = await this.client.get<ValueDto[]>(`${this.base()}/${categoryId}/customdatavalues`);
        const result: StoredValue<T>[] = [];
        for (const value of values) {
            try {
                if (value.value) result.push({ valueId: value.id, data: JSON.parse(value.value) as T });
            } catch {
                // Not ours or damaged: leave it alone.
            }
        }
        return result;
    }

    /** Creates the value, or replaces it when `valueId` is given. */
    async save<T>(shorty: CategoryShorty, data: T, valueId?: number): Promise<number> {
        const categoryId = (await this.categoryId(shorty, true))!;
        const value = JSON.stringify(data);
        if (value.length > MAX_VALUE_LENGTH) {
            throw new Error(
                t('Eintrag zu groß für den Datenspeicher ({length} von {max} Zeichen).', {
                    length: value.length,
                    max: MAX_VALUE_LENGTH,
                }),
            );
        }
        const path = `${this.base()}/${categoryId}/customdatavalues`;
        if (valueId !== undefined) {
            await this.client.put(`${path}/${valueId}`, { dataCategoryId: categoryId, value });
            return valueId;
        }
        const created = await this.client.post<ValueDto>(path, { dataCategoryId: categoryId, value });
        return created.id;
    }

    async remove(shorty: CategoryShorty, valueId: number): Promise<void> {
        const categoryId = await this.categoryId(shorty);
        if (categoryId === null) return;
        await this.client.deleteApi(`${this.base()}/${categoryId}/customdatavalues/${valueId}`);
    }
}
