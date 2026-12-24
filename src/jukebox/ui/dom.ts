export function $<T extends HTMLElement>(selector: string, root: ParentNode = document): T {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`Element fehlt: ${selector}`);
    return element;
}

export function textElement<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text: string,
    className?: string,
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
}
