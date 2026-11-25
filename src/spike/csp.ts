/** Pure helpers for Content-Security-Policy diagnostics. */

export interface ViolationRecord {
    time: string;
    directive: string;
    blockedUri: string;
    source: string;
    disposition: string;
    /** Where we learned about it: the DOM event or a ReportingObserver report. */
    via: 'event' | 'report';
}

/** The fields we read from SecurityPolicyViolationEvent or a CSP report body. */
export interface ViolationLike {
    effectiveDirective?: string;
    violatedDirective?: string;
    blockedURI?: string;
    blockedURL?: string;
    sourceFile?: string;
    lineNumber?: number;
    disposition?: string;
}

export function toViolationRecord(v: ViolationLike, via: ViolationRecord['via'], now = new Date()): ViolationRecord {
    const file = v.sourceFile ?? '';
    return {
        time: now.toISOString().slice(11, 19),
        directive: v.effectiveDirective || v.violatedDirective || '(unbekannt)',
        blockedUri: v.blockedURI || v.blockedURL || '(leer)',
        source: file ? `${file}${v.lineNumber ? `:${v.lineNumber}` : ''}` : '',
        disposition: v.disposition ?? 'enforce',
        via,
    };
}

/** Parses a CSP header value into directive -> source list. Multiple policies may be comma-joined. */
export function parseCsp(header: string): Map<string, string[]>[] {
    return header
        .split(',')
        .map((policy) => policy.trim())
        .filter(Boolean)
        .map((policy) => {
            const map = new Map<string, string[]>();
            for (const part of policy.split(';')) {
                const [name, ...sources] = part.trim().split(/\s+/);
                if (name && !map.has(name.toLowerCase())) map.set(name.toLowerCase(), sources);
            }
            return map;
        });
}

const FALLBACKS: Record<string, string[]> = {
    'script-src-elem': ['script-src', 'default-src'],
    'script-src': ['default-src'],
    'frame-src': ['child-src', 'default-src'],
    'child-src': ['default-src'],
    'connect-src': ['default-src'],
    'img-src': ['default-src'],
};

/** The source list that governs `directive`, following CSP fallback rules, or null if unrestricted. */
export function effectiveSources(policy: Map<string, string[]>, directive: string): string[] | null {
    for (const name of [directive, ...(FALLBACKS[directive] ?? [])]) {
        const sources = policy.get(name);
        if (sources) return sources;
    }
    return null;
}

function hostMatches(pattern: string, url: URL): boolean {
    let rest = pattern;
    const schemeMatch = /^([a-z][a-z0-9+.-]*):(\/\/)?/i.exec(rest);
    if (schemeMatch) {
        if (`${schemeMatch[1].toLowerCase()}:` !== url.protocol) return false;
        if (!schemeMatch[2]) return true; // bare scheme like "https:"
        rest = rest.slice(schemeMatch[0].length);
    } else if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return false;
    }
    const host = rest.split('/')[0].split(':')[0].toLowerCase();
    if (host === '*') return true;
    if (host.startsWith('*.')) return url.hostname.endsWith(host.slice(1));
    return url.hostname === host;
}

/**
 * Rough prediction whether a URL is allowed for a directive by ONE policy.
 * Ignores nonces/hashes/'strict-dynamic' and paths; good enough to explain a block, not to enforce.
 */
export function predictAllowed(
    policy: Map<string, string[]>,
    directive: string,
    target: string,
    selfOrigin: string,
): boolean {
    const sources = effectiveSources(policy, directive);
    if (sources === null) return true;
    const url = new URL(target);
    for (const raw of sources) {
        const s = raw.toLowerCase();
        if (s === "'none'") return false;
        if (s === "'self'" && url.origin === selfOrigin) return true;
        if (s.startsWith("'")) continue;
        if (hostMatches(s, url)) return true;
    }
    return false;
}

export type EmbedVerdict =
    | 'ok'
    | 'script-blocked'
    | 'frame-blocked'
    | 'youtube-error'
    | 'pending'
    | 'unclear';

export interface EmbedObservation {
    /** IFrame API: did window.YT.Player become available and onReady fire? */
    apiReady: boolean;
    /** Did any player reach PLAYING/BUFFERING/CUED? */
    apiPlayed: boolean;
    apiErrorCode: number | null;
    /** Did the plain iframes fire `load`? (Fires even for CSP-blocked frames in some browsers.) */
    plainIframeLoaded: boolean;
    violations: ViolationRecord[];
}

/** Turns what we observed into a single verdict. */
export function embedVerdict(o: EmbedObservation): EmbedVerdict {
    const hits = (prefix: string) =>
        o.violations.some((v) => v.directive.startsWith(prefix) && /youtube|ytimg|googlevideo/i.test(v.blockedUri));
    if (hits('frame-src') || hits('child-src')) return 'frame-blocked';
    if (hits('script-src')) return 'script-blocked';
    if (o.apiErrorCode !== null) return 'youtube-error';
    if (o.apiReady && o.apiPlayed) return 'ok';
    if (!o.apiReady && !o.plainIframeLoaded) return 'pending';
    return 'unclear';
}
