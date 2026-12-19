const ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * The video id from what an admin pastes: a bare id, a watch/share/embed/live/shorts URL.
 * Returns null for anything else.
 */
export function parseYouTubeId(input: string): string | null {
    const text = input.trim();
    if (ID.test(text)) return text;
    let url: URL;
    try {
        url = new URL(text.includes('://') ? text : `https://${text}`);
    } catch {
        return null;
    }
    const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
    let candidate: string | null = null;
    if (host === 'youtu.be') candidate = url.pathname.split('/')[1] ?? null;
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        candidate = url.searchParams.get('v');
        const match = /^\/(?:embed|live|shorts|v)\/([^/?#]+)/.exec(url.pathname);
        if (!candidate && match) candidate = match[1];
    }
    return candidate && ID.test(candidate) ? candidate : null;
}
