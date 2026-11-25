import { h, section } from '../spike/dom';

const QUESTIONS = [
    'Wo erscheint die Extension im ChurchTools-Menü (Name, Position, Icon)?',
    'Sieht ein normales Mitglied den Menüeintrag? Was passiert, wenn es die URL /ccm/<key>/ direkt aufruft?',
    'Sieht ein nicht angemeldeter Besucher etwas? (Privates Fenster, URL direkt aufrufen.)',
    'Welche Rechte gibt es für die Extension in der Rechteverwaltung, und welche Gruppe/Rolle hat sie standardmäßig?',
    'Läuft die Extension in einem iframe innerhalb der ChurchTools-Oberfläche oder als eigene Seite? (Panel 2: „Gerahmt“.)',
    'ChurchTools-App (iOS/Android): Taucht die Extension irgendwo auf (Menü, „Mehr“, Web-Ansicht)?',
    'Falls ja: Spielt das YouTube-Video in der App? Bleibt man angemeldet?',
    'Mobiler Browser (Safari iOS, Chrome Android): Spielt das Video, bleibt die Sitzung bestehen?',
];

export function navPanel(): HTMLElement {
    const { root, body } = section(
        'nav',
        '5. Navigation und Sichtbarkeit (manuell)',
        'Diese Fragen kann nur ein Mensch beantworten. Antworten bitte in SPIKE_RESULTS.md eintragen.',
    );
    body.append(h('ol', {}, ...QUESTIONS.map((q) => h('li', {}, q))));
    return root;
}
