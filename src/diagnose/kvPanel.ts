import { churchtoolsClient } from '@churchtools/churchtools-client';
import { badge, h, replace, section, table } from './dom';
import { runKvFlow, type KvClient, type KvResult } from './kvFlow';
import { report } from './report';

const client: KvClient = {
    get: (uri) => churchtoolsClient.get(uri),
    post: (uri, data) => churchtoolsClient.post(uri, data),
    put: (uri, data) => churchtoolsClient.put(uri, data),
};

export function kvPanel(extensionKey: string, userLabel: string): HTMLElement {
    const { root, body } = section(
        'kv',
        '4. Key-Value-Store',
        `Modul „${extensionKey}“ → Kategorie „spike“ → Zählerwert. ` +
            'Prüft, ob dieser Benutzer die Daten der Erweiterung lesen und schreiben darf.',
    );
    const out = h('div');
    const readBtn = h('button', { type: 'button' }, 'Nur lesen');
    const writeBtn = h('button', { type: 'button', class: 'primary' }, 'Zähler +1 schreiben');

    async function run(write: boolean) {
        readBtn.disabled = writeBtn.disabled = true;
        replace(out, badge('wait', 'läuft …'));
        let result: KvResult;
        try {
            result = await runKvFlow(client, extensionKey, userLabel, { write });
        } catch (error) {
            replace(out, badge('fail', 'Fehler'), ` ${(error as Error).message}`);
            readBtn.disabled = writeBtn.disabled = false;
            return;
        }
        report.kv = result.steps.map(({ label, request, ok, detail }) => ({ label, request, ok, detail }));
        replace(
            out,
            h(
                'p',
                {},
                badge(result.canRead ? 'ok' : 'fail', result.canRead ? 'Lesen OK' : 'Lesen nicht möglich'),
                ' ',
                write
                    ? badge(
                          result.canWrite ? 'ok' : 'fail',
                          result.canWrite ? 'Schreiben OK' : 'Schreiben nicht möglich',
                      )
                    : '',
                ' ',
                result.before
                    ? `Vorher: ${result.before.counter} (zuletzt ${result.before.updatedBy}, ${result.before.updatedAt})`
                    : 'Vorher: kein Wert',
                result.after ? ` → Nachher: ${result.after.counter}` : '',
            ),
            table(
                ['', 'Schritt', 'Anfrage', 'Ergebnis'],
                result.steps.map((s) => [
                    badge(s.ok ? 'ok' : 'fail', s.ok ? 'OK' : 'Fehler'),
                    s.label,
                    s.request,
                    s.detail,
                ]),
            ),
        );
        readBtn.disabled = writeBtn.disabled = false;
    }

    readBtn.addEventListener('click', () => void run(false));
    writeBtn.addEventListener('click', () => void run(true));
    body.append(h('div', { class: 'row' }, readBtn, writeBtn), out);
    void run(false);
    return root;
}
