/** Pure helpers for reading security-relevant response headers. */

export const INTERESTING_HEADERS = [
    'content-security-policy',
    'content-security-policy-report-only',
    'x-frame-options',
    'permissions-policy',
    'feature-policy',
    'referrer-policy',
    'cross-origin-embedder-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'x-content-type-options',
] as const;

export interface HeaderRow {
    name: string;
    value: string | null;
}

interface HeaderSource {
    get(name: string): string | null;
}

export function summarizeHeaders(headers: HeaderSource): HeaderRow[] {
    return INTERESTING_HEADERS.map((name) => ({ name, value: headers.get(name) }));
}

/** Extracts the policy from a Permissions-Policy header for one feature, e.g. "autoplay". */
export function permissionsPolicyFor(header: string | null, feature: string): string | null {
    if (!header) return null;
    for (const part of header.split(',')) {
        const [name, ...value] = part.split('=');
        if (name.trim().toLowerCase() === feature) return value.join('=').trim();
    }
    return null;
}
