/** Tiny DOM helpers. Text always goes through textContent, never innerHTML. */

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | boolean | ((e: Event) => void)> = {},
    ...children: Child[]
): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
        if (typeof value === 'function') el.addEventListener(name.replace(/^on/, ''), value);
        else if (value === true) el.setAttribute(name, '');
        else if (value !== false) el.setAttribute(name, value);
    }
    for (const c of children) if (c) el.append(c);
    return el;
}

export function replace(el: Element, ...children: Child[]): void {
    el.replaceChildren(...(children.filter(Boolean) as (Node | string)[]));
}

export type Status = 'ok' | 'fail' | 'warn' | 'wait' | 'info';

export function badge(status: Status, text: string): HTMLSpanElement {
    return h('span', { class: `badge badge-${status}` }, text);
}

export function table(head: string[], rows: (string | Node)[][]): HTMLTableElement {
    return h(
        'table',
        {},
        h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))),
        h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c))))),
    );
}

export function section(id: string, title: string, intro: string): { root: HTMLElement; body: HTMLDivElement } {
    const body = h('div', { class: 'body' });
    const root = h('section', { id, class: 'panel' }, h('h2', {}, title), h('p', { class: 'intro' }, intro), body);
    return { root, body };
}

/** A log list that appends timestamped lines. */
export function logList(): { el: HTMLOListElement; add: (text: string, status?: Status) => void; lines: string[] } {
    const el = h('ol', { class: 'log' });
    const lines: string[] = [];
    return {
        el,
        lines,
        add(text, status = 'info') {
            const line = `${new Date().toISOString().slice(11, 19)} ${text}`;
            lines.push(line);
            el.append(h('li', { class: `log-${status}` }, line));
        },
    };
}
