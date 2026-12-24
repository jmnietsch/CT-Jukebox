/** Collects findings from all panels so they can be copied into notes or an issue. */

export interface Report {
    meta: Record<string, string>;
    youtube: { verdict: string; log: string[] };
    violations: { time: string; directive: string; blockedUri: string; source: string; via: string }[];
    headers: { name: string; value: string | null }[];
    context: Record<string, string>;
    session: Record<string, string>;
    permissions: string;
    kv: { label: string; request: string; ok: boolean; detail: string }[];
}

export const report: Report = {
    meta: {},
    youtube: { verdict: 'pending', log: [] },
    violations: [],
    headers: [],
    context: {},
    session: {},
    permissions: '',
    kv: [],
};

function kvLines(rec: Record<string, string>): string[] {
    return Object.entries(rec).map(([k, v]) => `- ${k}: ${v}`);
}

export function reportMarkdown(r: Report): string {
    const out: string[] = [];
    out.push('## Diagnose-Bericht', '', ...kvLines(r.meta), '');
    out.push('### YouTube', '', `Verdict: **${r.youtube.verdict}**`, '', '```', ...r.youtube.log, '```', '');
    out.push('### CSP-Verstöße', '');
    if (r.violations.length === 0) out.push('(keine)');
    for (const v of r.violations) out.push(`- ${v.time} ${v.directive} blocked ${v.blockedUri} ${v.source} (${v.via})`);
    out.push('', '### Header der Extension-Seite', '');
    for (const h of r.headers) out.push(`- ${h.name}: ${h.value ?? '(nicht gesetzt)'}`);
    out.push('', '### Kontext', '', ...kvLines(r.context), '');
    out.push('### Session', '', ...kvLines(r.session), '');
    out.push(
        '### Berechtigungen (/permissions/global, Auszug)',
        '',
        '```json',
        r.permissions || '(nicht geladen)',
        '```',
        '',
    );
    out.push('### KV-Store', '');
    for (const s of r.kv) out.push(`- ${s.ok ? 'OK ' : 'FAIL'} ${s.label} — ${s.request} — ${s.detail}`);
    return out.join('\n');
}
