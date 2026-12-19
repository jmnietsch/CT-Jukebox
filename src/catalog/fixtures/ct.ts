import type { CtAgendaLike, CtEventLike, CtPersonLike, CtSongLike } from '../build';

/** Shaped like our instance's answers (as observed on a real instance). */
export function person(id: number, firstName: string, lastName = 'Muster'): CtPersonLike & { title: string } {
    return {
        domainIdentifier: String(id),
        title: `${firstName} ${lastName}`,
        frontendUrl: `https://example.church.tools/publicgroup/person/${id}`,
        domainAttributes: { firstName },
    };
}

export const event: CtEventLike = {
    id: 2064,
    name: 'Gottesdienst',
    startDate: '2026-11-15T09:00:00Z',
    isCanceled: false,
    calendar: { domainIdentifier: '2' },
    eventServices: [
        { serviceId: 7, isAccepted: true, person: person(11, 'Anna') },
        { serviceId: 7, isAccepted: false, person: person(12, 'Ben') },
        { serviceId: 3, isAccepted: true, person: person(13, 'Carla') },
    ],
};

export const agenda: CtAgendaLike = {
    items: [
        { id: 900, type: 'header', position: 1, title: 'Ankommen' },
        {
            id: 901,
            type: 'song',
            position: 2,
            title: 'FJ5, 126 - Ich folge dir',
            song: { songId: 47, arrangementId: 52, title: 'FJ5, 126 - Ich folge dir' },
            responsible: {
                text: '[Musik]',
                persons: [
                    { service: 'Musik', accepted: true, person: person(11, 'Anna') },
                    { service: 'Musik', accepted: false, person: person(12, 'Ben') },
                    { service: 'Musik', accepted: true, person: null },
                ],
            },
        },
        { id: 902, type: 'normal', position: 3, title: 'Predigt' },
        {
            // Variant C: empty item title, the linked song carries the name.
            id: 903,
            type: 'song',
            position: 4,
            title: '',
            song: { songId: 65, arrangementId: 75 },
            responsible: {
                text: '[Musik]',
                persons: [{ service: 'Musik', accepted: true, person: person(14, 'Miriam') }],
            },
        },
        // Older agendas: a song as a plain text item.
        { id: 904, type: 'text', position: 5, title: 'Lied: Großer Gott, wir loben dich' },
    ],
};

export const songs: CtSongLike[] = [
    { id: 47, name: 'FJ5, 126 - Ich folge dir', ccli: '41099' },
    { id: 65, name: 'FJ4, 130 - Heilig, heilig das Lamm Gottes', ccli: '5561759' },
];
