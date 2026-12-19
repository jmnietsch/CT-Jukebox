/** Small DOM helpers shared by the admin and editor views. */
export function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<Record<string, string>> = {},
    ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) if (value !== undefined) element.setAttribute(key, value);
    element.append(...children);
    return element;
}

export function errorText(error: unknown): string {
    const response = (error as { response?: { status?: number; data?: { message?: string } } })?.response;
    if (response?.status) return `HTTP ${response.status}${response.data?.message ? `: ${response.data.message}` : ''}`;
    return error instanceof Error ? error.message : String(error);
}

export function button(label: string, variant: 'primary' | 'secondary' = 'secondary', extra = ''): HTMLButtonElement {
    return el('button', { type: 'button', class: `button button-${variant}${extra ? ` ${extra}` : ''}` }, label);
}
