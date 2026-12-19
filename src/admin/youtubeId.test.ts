import { describe, expect, it } from 'vitest';
import { parseYouTubeId } from './youtubeId';

describe('parseYouTubeId', () => {
    it.each([
        ['testVideo01', 'testVideo01'],
        ['https://www.youtube.com/watch?v=testVideo01&t=1441s', 'testVideo01'],
        ['https://youtu.be/testVideo01?si=abc', 'testVideo01'],
        ['youtube.com/live/testVideo01', 'testVideo01'],
        ['https://www.youtube-nocookie.com/embed/testVideo01', 'testVideo01'],
        ['https://m.youtube.com/shorts/testVideo01', 'testVideo01'],
    ])('reads %s', (input, id) => {
        expect(parseYouTubeId(input)).toBe(id);
    });

    it.each(['', 'abc', 'https://vimeo.com/testVideo01', 'https://youtube.com/watch?v=too-short'])(
        'rejects %s',
        (input) => {
            expect(parseYouTubeId(input)).toBeNull();
        },
    );
});
