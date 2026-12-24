import { describe, expect, it } from 'vitest';
import { embedUrl, parsePlayerMessage } from './embedPlayer';

describe('embedUrl', () => {
    it('turns on the JS API and keeps the player vars', () => {
        const url = new URL(embedUrl('testVideo01', { controls: 0, origin: 'https://x.church.tools' }, 3));
        expect(url.origin + url.pathname).toBe('https://www.youtube.com/embed/testVideo01');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            controls: '0',
            origin: 'https://x.church.tools',
            enablejsapi: '1',
            widgetid: '3',
        });
    });
});

describe('parsePlayerMessage', () => {
    it("reads the player's JSON messages for this player", () => {
        expect(parsePlayerMessage('{"event":"infoDelivery","id":2,"info":{"currentTime":12.5}}', 2)).toEqual({
            event: 'infoDelivery',
            info: { currentTime: 12.5 },
        });
        expect(parsePlayerMessage({ event: 'onReady', id: 2 }, 2)).toEqual({ event: 'onReady', info: undefined });
    });

    it('ignores other players, junk and foreign messages', () => {
        expect(parsePlayerMessage('{"event":"onReady","id":3}', 2)).toBeNull();
        expect(parsePlayerMessage('not json', 2)).toBeNull();
        expect(parsePlayerMessage({ type: 'webpackOk' }, 2)).toBeNull();
    });
});
