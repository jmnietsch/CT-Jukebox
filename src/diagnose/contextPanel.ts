import { parseCsp, predictAllowed } from './csp';
import { badge, h, section, table } from './dom';
import { permissionsPolicyFor, summarizeHeaders } from './headers';
import { report } from './report';

const PROBES: [string, string][] = [
    ['script-src', 'https://www.youtube.com/iframe_api'],
    ['script-src', 'https://www.youtube.com/s/player/x/www-widgetapi.js'],
    ['frame-src', 'https://www.youtube.com/embed/x'],
    ['frame-src', 'https://www.youtube-nocookie.com/embed/x'],
    ['img-src', 'https://i.ytimg.com/vi/x/hqdefault.jpg'],
];

/** Information about how the page is embedded. Cross-origin parents can't be inspected. */
function frameContext(): Record<string, string> {
    const ctx: Record<string, string> = {
        URL: window.location.href,
        Origin: window.location.origin,
        'Gerahmt (window.top !== window)': String(window.top !== window),
        'document.referrer': document.referrer || '(leer)',
        'window.settings vorhanden': String(Boolean((window as unknown as { settings?: unknown }).settings)),
        'User-Agent': navigator.userAgent,
    };
    try {
        const fe = window.frameElement;
        if (fe) {
            ctx['iframe sandbox'] = fe.getAttribute('sandbox') ?? '(kein sandbox-Attribut)';
            ctx['iframe allow'] = fe.getAttribute('allow') ?? '(kein allow-Attribut)';
            ctx['iframe referrerpolicy'] = fe.getAttribute('referrerpolicy') ?? '(nicht gesetzt)';
            ctx['Elternseite'] = window.parent.location.href;
        } else if (window.top !== window) {
            ctx['iframe-Attribute'] = 'nicht lesbar (Elternseite hat anderen Origin)';
        }
    } catch {
        ctx['iframe-Attribute'] = 'nicht lesbar (Zugriff verweigert)';
    }
    const fp = (document as unknown as { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
    if (fp) {
        ctx['featurePolicy autoplay'] = String(fp.allowsFeature('autoplay'));
        ctx['featurePolicy encrypted-media'] = String(fp.allowsFeature('encrypted-media'));
    }
    const metas = [...document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')];
    ctx['CSP per <meta>'] = metas.length ? metas.map((m) => m.getAttribute('content')).join(' | ') : '(keine)';
    return ctx;
}

export function contextPanel(): HTMLElement {
    const { root, body } = section(
        'context',
        '2. Header und Einbettungskontext',
        'Die Antwort-Header der Extension-Seite, per fetch derselben URL gelesen. ' +
            'Fehlt hier etwas, das du in DevTools siehst: DevTools gilt.',
    );
    const ctx = frameContext();
    report.context = ctx;
    body.append(
        h('h3', {}, 'Kontext'),
        table(
            ['', ''],
            Object.entries(ctx).map(([k, v]) => [k, v]),
        ),
        h('h3', {}, 'Antwort-Header'),
    );
    const headerArea = h('div', {}, badge('wait', 'lädt'));
    body.append(headerArea, devtoolsHelp());

    fetch(window.location.href, { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => {
            const rows = summarizeHeaders(res.headers);
            report.headers = rows;
            const csp = res.headers.get('content-security-policy');
            const cspRo = res.headers.get('content-security-policy-report-only');
            headerArea.replaceChildren(
                h('p', {}, `HTTP ${res.status} für ${res.url}`),
                table(
                    ['Header', 'Wert'],
                    rows.map((r) => [r.name, r.value ?? '(nicht gesetzt)']),
                ),
                h('h3', {}, 'Vorhersage aus der CSP'),
                predictions(csp, 'enforce'),
                cspRo ? predictions(cspRo, 'report-only') : '',
                h(
                    'p',
                    {},
                    `Permissions-Policy autoplay: ${permissionsPolicyFor(res.headers.get('permissions-policy'), 'autoplay') ?? '(nicht eingeschränkt)'}`,
                ),
            );
        })
        .catch((error: Error) => {
            headerArea.replaceChildren(badge('fail', 'Fehler'), ` Header nicht lesbar: ${error.message}`);
        });
    return root;
}

function predictions(header: string | null, label: string): Node {
    if (!header) return h('p', {}, badge('ok', label), ' Keine CSP: nichts wird durch eine CSP blockiert.');
    const policies = parseCsp(header);
    return table(
        [`Direktive (${label})`, 'Ziel', 'Erlaubt?'],
        PROBES.map(([directive, url]) => {
            const ok = policies.every((p) => predictAllowed(p, directive, url, window.location.origin));
            return [directive, url, badge(ok ? 'ok' : 'fail', ok ? 'ja' : 'nein')];
        }),
    );
}

function devtoolsHelp(): Node {
    return h(
        'details',
        {},
        h('summary', {}, 'So prüfst du es in DevTools'),
        h(
            'ol',
            {},
            h('li', {}, 'DevTools öffnen (F12), Tab „Network“, „Disable cache“ an, Seite neu laden.'),
            h(
                'li',
                {},
                'Ganz oben die Anfrage vom Typ „document“ für /ccm/<key>/ anklicken, dann „Headers“ → „Response Headers“.',
            ),
            h('li', {}, 'Dort Content-Security-Policy, X-Frame-Options und Permissions-Policy abschreiben.'),
            h(
                'li',
                {},
                'Ist die Seite in ChurchTools eingerahmt: dieselbe Prüfung für die äußere ChurchTools-Seite, und im Tab „Elements“ das <iframe> der Extension suchen (Attribute sandbox und allow).',
            ),
            h(
                'li',
                {},
                'Tab „Console“: nach „Content-Security-Policy“ oder „Refused to“ filtern. Verstöße vor dem Start dieses Skripts stehen nur dort.',
            ),
            h(
                'li',
                {},
                'Im YouTube-Player rechte Maustaste → „Statistiken für Interessierte“ zeigt, ob Video-Daten fließen.',
            ),
        ),
    );
}
