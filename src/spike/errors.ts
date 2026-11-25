/** Turns errors from churchtools-client (axios) or fetch into something we can show. */

export interface ErrorInfo {
    status: number | null;
    message: string;
    /** German hint for the page. */
    hint: string;
}

interface AxiosLike {
    response?: { status?: number; data?: unknown };
    message?: string;
}

function messageFromBody(data: unknown): string | null {
    if (typeof data === 'string') return data.slice(0, 300);
    if (data && typeof data === 'object') {
        const d = data as Record<string, unknown>;
        if (typeof d.message === 'string') return d.message;
        if (typeof d.translatedMessage === 'string') return d.translatedMessage;
    }
    return null;
}

export function hintForStatus(status: number | null): string {
    switch (status) {
        case null:
            return 'Keine HTTP-Antwort (Netzwerk, CORS oder blockiert).';
        case 401:
            return 'Nicht angemeldet.';
        case 403:
            return 'Angemeldet, aber keine Berechtigung.';
        case 404:
            return 'Nicht gefunden (Pfad oder ID falsch, oder Endpunkt existiert nicht).';
        case 409:
            return 'Konflikt (existiert schon?).';
        case 422:
            return 'Ungültige Daten (Validierung).';
        case 429:
            return 'Zu viele Anfragen (Rate Limit).';
        default:
            return status >= 500 ? 'Serverfehler.' : '';
    }
}

export function describeError(error: unknown): ErrorInfo {
    if (error && typeof error === 'object') {
        const e = error as AxiosLike;
        const status = typeof e.response?.status === 'number' ? e.response.status : null;
        const message = messageFromBody(e.response?.data) ?? e.message ?? String(error);
        return { status, message, hint: hintForStatus(status) };
    }
    return { status: null, message: String(error), hint: hintForStatus(null) };
}
