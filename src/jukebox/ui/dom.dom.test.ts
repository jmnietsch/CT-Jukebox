// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { $, textElement } from './dom';

describe('dom helpers', () => {
    /**
     * Claim: $ finds an element within the given root and fails loudly when it is missing.
     * Checks: returned element identity, and the thrown "Element fehlt" message.
     */
    it('$ returns the element or throws', () => {
        const root = document.createElement('div');
        root.innerHTML = `<span id="a"></span>`;
        expect($('#a', root)).toBe(root.firstElementChild);
        expect(() => $('#missing', root)).toThrow('Element fehlt: #missing');
    });

    /**
     * Claim: textElement inserts text as text (never as HTML) and sets the class when given.
     * Checks: tag name, textContent, absence of child elements for markup text, className.
     */
    it('textElement creates text-only elements', () => {
        const element = textElement('p', '<b>x</b>', 'note');
        expect(element.tagName).toBe('P');
        expect(element.textContent).toBe('<b>x</b>');
        expect(element.children).toHaveLength(0);
        expect(element.className).toBe('note');
        expect(textElement('span', 'y').className).toBe('');
    });
});
