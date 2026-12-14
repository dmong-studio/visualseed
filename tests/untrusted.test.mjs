// Données non fiables (axe A3, 20 novembre 2026) : brouillon du Labo, image envoyée au Labo,
// JSON collé. Taille (2 Mo), lecture, objet, structure et plafonds de coût, avant d'ouvrir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    readUntrustedJson,
    generatorIntakeIssues,
    documentIssues,
    validateGenerator,
} from '../js/generator.js';
import { LIMITS } from '../js/engine/limits.js';

const fr = { locale: 'fr' };

test('readUntrustedJson : 2 Mo au plus, JSON lisible, un objet', () => {
    const small = JSON.stringify({ layers: [{ id: 'f' }] });
    assert.deepEqual(readUntrustedJson(small, fr), { value: { layers: [{ id: 'f' }] } });
    // 2 Mo tout juste : accepté ; un octet de plus : refusé avant d'être lu
    const pad = n => JSON.stringify({ x: 'a'.repeat(n - 8) });
    assert.equal(pad(LIMITS.jsonBytes).length, LIMITS.jsonBytes);
    assert.ok(readUntrustedJson(pad(LIMITS.jsonBytes), fr).value);
    const big = readUntrustedJson(pad(LIMITS.jsonBytes + 1), fr);
    assert.deepEqual(big, {
        error: 'fichier trop gros (2049 Ko, au plus 2048 Ko)',
        code: 'tooLarge',
    });
    // Octets UTF-8, pas caractères : 700 000 « € » font 2,1 Mo
    assert.equal(readUntrustedJson(JSON.stringify({ x: '€'.repeat(700000) }), fr).code, 'tooLarge');
    const bad = readUntrustedJson('{"a":', fr);
    assert.equal(bad.code, 'unreadable');
    assert.ok(bad.error.startsWith('JSON illisible (') && bad.detail, bad.error);
    for (const text of ['null', '[]', '5', '"texte"', 'true'])
        assert.deepEqual(
            readUntrustedJson(text, fr),
            { error: 'le JSON doit être un objet, de la forme { … }', code: 'notObject' },
            text
        );
    assert.equal(readUntrustedJson(null, fr).code, 'notObject');
    assert.equal(
        readUntrustedJson('[]', { locale: 'en' }).error,
        'the JSON must be an object, shaped { … }'
    );
});

test("readUntrustedJson : clés interdites retirées d'un document, gardées dans un générateur", () => {
    const text =
        '{"layers":[{"id":"f","__proto__":{"x":1},"shapes":{"constructor":{"usage":1},"discs":{"usage":1}}}],"prototype":2}';
    const doc = readUntrustedJson(text, { kind: 'document', ...fr }).value;
    assert.deepEqual(doc, { layers: [{ id: 'f', shapes: { discs: { usage: 1 } } }] });
    assert.ok(!('x' in {}));
    // Générateur : le validateur doit pouvoir les signaler (le code les ignore, faille F2)
    const gen = readUntrustedJson(text, fr).value;
    assert.ok(Object.hasOwn(gen, 'prototype') && Object.hasOwn(gen.layers[0], '__proto__'));
});

test("generatorIntakeIssues : les 58 galeries s'ouvrent ; structure, calques et plafonds refusés", async () => {
    const dir = new URL('../generators/', import.meta.url);
    const ids = JSON.parse(await readFile(new URL('index.json', dir), 'utf8'));
    assert.equal(ids.length, 58);
    for (const id of ids) {
        const text = await readFile(new URL(`${id}.json`, dir), 'utf8');
        const read = readUntrustedJson(text, fr);
        assert.ok(read.value, id);
        assert.deepEqual(generatorIntakeIssues(read.value, fr), [], id);
    }
    const ok = { id: 'x', layers: [{ id: 'f' }] };
    const cases = [
        [{ id: 'x' }, ['aucun calque']],
        [{ ...ok, layers: [] }, ['aucun calque']],
        [{ ...ok, layers: [null] }, ['layers[0] : objet attendu']],
        [
            { ...ok, axes: { a: { values: ['v'], targets: 'f' } } },
            ['axes.a.targets : liste attendue'],
        ],
        [{ ...ok, showcase: [null] }, ['showcase[0] : objet attendu']],
        [
            { ...ok, axes: { p: { range: { min: 0, max: 1 }, samples: 1e8 } } },
            ['axe "p" : samples 100000000, au plus 50 (plafond de coût)'],
        ],
    ];
    for (const [gen, expected] of cases) assert.deepEqual(generatorIntakeIssues(gen, fr), expected);
    // Un brouillon en cours peut avoir d'autres messages du validateur : il s'ouvre quand même
    const draft = { id: '', title: '', layers: [{ id: 'f', shapes: { triangles: {} } }] };
    assert.deepEqual(generatorIntakeIssues(draft, fr), []);
    assert.ok(validateGenerator(draft, fr).length > 0);
});

test("documentIssues : formes acceptées, structure, nombre de calques et plafonds d'un calque", () => {
    for (const doc of [
        { seed: 's', layers: [{ id: 'f', density: 12 }] },
        { seed: 's', options: { density: 12 } },
        { density: 12 },
        { seed: 's', layers: [] },
    ])
        assert.deepEqual(documentIssues(doc, fr), [], JSON.stringify(doc));
    const cases = [
        [{ layers: 'f' }, ['layers : liste attendue']],
        [{ layers: [{ id: 'f' }, 5] }, ['layers[1] : objet attendu']],
        [{ options: [] }, ['options : objet attendu']],
        [
            { layers: Array.from({ length: 51 }, (_, i) => ({ id: `c${i}` })) },
            ['51 calques, au plus 50 (plafond de coût)'],
        ],
        [
            { layers: [{ id: 'f', density: 1e6 }] },
            [
                'calque "f" : density : 1000000 dépasse le plafond de coût (2000) ; le moteur dessine avec 2000',
            ],
        ],
        [
            { options: { sizeField: { type: 'noise', scale: 30000 } } },
            [
                'calque "?" : sizeField.scale : 30000 dépasse le plafond de coût (100) ; le moteur dessine avec 100',
            ],
        ],
        [{ density: 'beaucoup' }, ['calque "?" : density : nombre attendu, reçu "beaucoup"']],
        [null, ['le générateur doit être un objet JSON, de la forme { "id": …, "layers": [ … ] }']],
    ];
    for (const [doc, expected] of cases) assert.deepEqual(documentIssues(doc, fr), expected);
    assert.deepEqual(documentIssues({ layers: 'f' }, { locale: 'en' }), ['layers: list expected']);
});
