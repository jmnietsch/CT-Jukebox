import { churchtoolsClient } from '@churchtools/churchtools-client';
import { badge, h, section, table } from './dom';
import { describeError } from './errors';
import { report } from './report';

interface PersonLike {
    id: number;
    firstName?: string;
    lastName?: string;
}

export interface SessionInfo {
    person: PersonLike | null;
    label: string;
}

/**
 * GET /whoami: without login it answers
 * 200 with id -1 "Anonymous"; with ?only_allow_authenticated=true it answers 401.
 */
export async function sessionPanel(apiBase: string): Promise<{ el: HTMLElement; session: SessionInfo }> {
    const { root, body } = section(
        'session',
        '3. Session',
        'Wer ist angemeldet? Die Extension nutzt die ChurchTools-Sitzung des Browsers, kein eigenes Login.',
    );
    const rows: [string, string | Node][] = [];
    let person: PersonLike | null = null;

    try {
        person = await churchtoolsClient.get<PersonLike>('/whoami');
        const anon = person.id === -1;
        rows.push([
            'GET /whoami (Client, mit Sitzung)',
            h(
                'span',
                {},
                badge(anon ? 'warn' : 'ok', anon ? 'anonym' : 'angemeldet'),
                ` id=${person.id} ${person.firstName ?? ''} ${person.lastName ?? ''}`,
            ),
        ]);
    } catch (error) {
        const e = describeError(error);
        rows.push([
            'GET /whoami (Client, mit Sitzung)',
            h('span', {}, badge('fail', String(e.status ?? '–')), ` ${e.hint} ${e.message}`),
        ]);
    }

    // The same call without cookies shows what an anonymous visitor gets.
    for (const [label, query] of [
        ['ohne Cookies', ''],
        ['ohne Cookies, only_allow_authenticated', '?only_allow_authenticated=true'],
    ] as const) {
        try {
            const res = await fetch(`${apiBase}/api/whoami${query}`, {
                credentials: 'omit',
                headers: { Accept: 'application/json', 'X-Diagnose-Anonymous': '1' },
            });
            let detail = `HTTP ${res.status}`;
            try {
                const json = (await res.json()) as { data?: PersonLike };
                if (json.data) detail += ` id=${json.data.id} ${json.data.lastName ?? ''}`;
            } catch {
                // empty body
            }
            rows.push([`GET /whoami (${label})`, detail]);
        } catch (error) {
            rows.push([`GET /whoami (${label})`, `kein Ergebnis: ${(error as Error).message}`]);
        }
    }

    const label =
        person && person.id !== -1
            ? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() || `#${person.id}`
            : 'anonym';
    report.session = Object.fromEntries(rows.map(([k, v]) => [k, typeof v === 'string' ? v : (v.textContent ?? '')]));

    // Global permissions: shows whether the user has rights for our custom module.
    const permsEl = h('pre', { class: 'json' }, 'lädt …');
    churchtoolsClient
        .get<Record<string, unknown>>('/permissions/global')
        .then((perms) => {
            const modules = Object.keys(perms);
            const custom = Object.fromEntries(
                Object.entries(perms).filter(
                    ([, v]) => v && typeof v === 'object' && 'view custom data' in (v as object),
                ),
            );
            const text =
                `Module mit Rechten: ${modules.join(', ')}\n\n` +
                (Object.keys(custom).length
                    ? `Custom-Module (Extensions):\n${JSON.stringify(custom, null, 2)}`
                    : 'Keine Custom-Module-Rechte für diesen Benutzer.');
            permsEl.textContent = text;
            report.permissions = text;
        })
        .catch((error) => {
            const e = describeError(error);
            permsEl.textContent = `Fehler ${e.status ?? '–'}: ${e.hint} ${e.message}`;
            report.permissions = permsEl.textContent;
        });

    body.append(table(['Anfrage', 'Ergebnis'], rows), h('h3', {}, 'Berechtigungen (GET /permissions/global)'), permsEl);
    return { el: root, session: { person, label } };
}
