// Générateurs piégés : aucune pollution de prototype, refus par le validateur
// (failles F1 et F2 relevées le 20 novembre 2026) ; noms hérités
// des objets JavaScript (R1), identifiant réservé (F5), valeurs d'axe non scalaires (F3).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
    resolveGenerator,
    mergePatch,
    toPatchForm,
    validateGenerator,
    applyAxisValue,
    isUnsafeKey,
} from '../js/generator.js';
import { VisualSeed } from '../js/VisualSeed.js';
import { makeCanvas } from './mock-canvas.mjs';

const PROBES = ['pollue', 'polluePatch', 'pollueCible', 'pollueCalque', 'pollueTableau'];

// Si un test échoue, la pollution ne doit pas fausser les suivants
afterEach(() => {
    for (const k of PROBES) delete Object.prototype[k];
});
const clean = () => PROBES.every(k => !(k in {}));

const base = () => ({
    id: 'piege',
    lang: 'fr',
    title: 'Piège',
    engineVersion: 2,
    layers: [{ id: 'fond', density: 3 }],
});

test('isUnsafeKey : __proto__, constructor, prototype', () => {
    for (const k of ['__proto__', 'constructor', 'prototype']) assert.ok(isUnsafeKey(k), k);
    for (const k of ['proto', 'palette', '__proto', 'constructors']) assert.ok(!isUnsafeKey(k), k);
});

test('mergePatch ignore les clés interdites, à toute profondeur', () => {
    const target = { a: { b: 1 } };
    mergePatch(
        target,
        JSON.parse('{"__proto__": {"pollue": 1}, "a": {"__proto__": {"pollue": 2}}}')
    );
    mergePatch(target, JSON.parse('{"constructor": {"prototype": {"pollue": 3}}}'));
    // Objet nouvellement posé : ses clés interdites sont retirées, tableaux compris
    mergePatch(
        target,
        JSON.parse(
            '{"c": {"__proto__": {"pollue": 4}, "d": [{"__proto__": {"pollueTableau": 5}}]}}'
        )
    );
    assert.ok(clean());
    assert.deepEqual(Object.keys(target.c), ['d']);
    assert.ok(!Object.hasOwn(target.c.d[0], '__proto__'));
    assert.equal(Object.getPrototypeOf(target.a), Object.prototype);
});

test('patch d’une valeur d’axe : pas de pollution, même image que sans la clé', () => {
    const gen = {
        ...base(),
        axes: { a: { label: 'a', values: { v: 1 }, patches: { v: {} } } },
    };
    const sain = resolveGenerator(gen, 's', { a: 'v' }).doc;
    gen.axes.a.patches.v = JSON.parse('{"fond": {"__proto__": {"polluePatch": "oui"}}}');
    const piege = resolveGenerator(gen, 's', { a: 'v' }).doc;
    assert.ok(clean());
    assert.deepEqual(piege, sain);
});

test('cible d’un axe continu passant par __proto__ : ignorée', () => {
    const gen = {
        ...base(),
        axes: {
            c: {
                label: 'c',
                range: { min: 1, max: 2 },
                targets: [{ layer: 'fond', path: '__proto__.pollueCible' }],
            },
        },
    };
    resolveGenerator(gen, 's');
    applyAxisValue(gen, structuredClone(gen.layers), 'c', 1.5);
    assert.ok(clean());
    gen.axes.c.targets[0].path = 'constructor.prototype.pollueCible';
    resolveGenerator(gen, 's');
    assert.ok(clean());
});

test('calque et placeholders : une clé interdite dans le JSON n’est pas recopiée', () => {
    const gen = base();
    gen.layers = JSON.parse('[{"id": "fond", "__proto__": {"pollueCalque": 1}, "density": 3}]');
    const { doc } = resolveGenerator(gen, 's');
    assert.ok(clean());
    assert.equal(Object.getPrototypeOf(doc.layers[0]), Object.prototype);
    assert.ok(!('pollueCalque' in doc.layers[0]));
    // Conversion au format du Labo : rien ne passe non plus
    toPatchForm(gen);
    assert.ok(clean());
});

test('validateur : clés interdites, chemin interdit, poids et bornes non numériques', () => {
    const gen = {
        ...base(),
        axes: {
            a: { label: 'a', values: { v: '1"><img src=x>', w: 2 }, patches: { v: {} } },
            c: {
                label: 'c',
                range: { min: '0"><img>', max: 1, step: 'x' },
                samples: '5',
                targets: [{ layer: 'fond', path: '__proto__.x' }],
            },
        },
    };
    gen.axes.a.patches.v = JSON.parse('{"fond": {"__proto__": {"pollue": 1}}}');
    const issues = validateGenerator(gen, { locale: 'fr' });
    assert.ok(clean());
    const has = text => issues.some(i => i.includes(text));
    assert.ok(has('clé interdite axes.a.patches.v.fond.__proto__'), issues.join(' | '));
    assert.ok(has('axe "a" : chaque poids doit être un nombre positif ou nul'), issues.join(' | '));
    for (const field of ['min', 'step', 'samples'])
        assert.ok(
            has(`axe "c" : ${field} doit être un nombre`),
            `${field} : ${issues.join(' | ')}`
        );
    assert.ok(has('axe "c" : path "__proto__.x" interdit'), issues.join(' | '));
    // Messages en anglais
    const en = validateGenerator(gen, { locale: 'en' });
    assert.ok(
        en.some(i => i.startsWith('forbidden key axes.a.patches.v.fond.__proto__')),
        en.join(' | ')
    );
});

// ---------------------------------------------------------------------------
// Revérification du 20 novembre 2026 : F3 (validateur), F5, R1
// ---------------------------------------------------------------------------

/** Noms que tout objet JavaScript hérite : lus par table[nom], ils trouvaient une fonction. */
const INHERITED = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];

const offscreen = [];
VisualSeed.createCanvas = (w, h) => {
    const c = makeCanvas(w, h);
    offscreen.push(c);
    return c;
};

/** Dessine un document en PNG (canvas simulé) et en SVG ; échoue si le moteur plante. */
function drawsWithoutCrash(doc, label) {
    const warn = console.warn;
    console.warn = () => {}; // engineVersion inconnue : avertissement attendu
    try {
        assert.doesNotThrow(() => VisualSeed.render(makeCanvas(), 's', doc), `PNG : ${label}`);
        assert.doesNotThrow(() => VisualSeed.renderSVG('s', doc), `SVG : ${label}`);
    } finally {
        console.warn = warn;
    }
}

/** Valide sans planter et rend les messages (« | » entre eux, pour les assertions). */
function issuesOf(gen, locale = 'fr') {
    let issues;
    assert.doesNotThrow(() => (issues = validateGenerator(gen, { locale })), gen.id);
    return issues;
}

test('R1 : nom hérité comme ancre de layoutTransform : signalé, dessiné sans planter', () => {
    for (const name of INHERITED) {
        // Le validateur contrôle les calques des images de la vitrine et des valeurs d'axe
        const gen = { ...base(), showcase: [{ seed: 's' }] };
        gen.layers[0].layoutTransform = { origin: name };
        assert.ok(
            issuesOf(gen).some(i => i.includes(`ancre inconnue "${name}"`)),
            name
        );
        drawsWithoutCrash(resolveGenerator(gen, 's').doc, `origin ${name}`);
        // Choix pondéré entre ancres : le nom tiré est contrôlé de la même façon
        gen.layers[0].layoutTransform = { origin: { center: 1, [name]: 1e9 } };
        drawsWithoutCrash(resolveGenerator(gen, 's').doc, `origin pondérée ${name}`);
    }
});

test('R1 : nom hérité comme palette : signalé, dessiné avec la palette par défaut', () => {
    for (const name of INHERITED) {
        const gen = {
            ...base(),
            layers: [{ id: 'fond', density: 3, palette: name }],
            showcase: [{ seed: 's' }],
        };
        assert.ok(
            issuesOf(gen).some(i => i.includes(`palette inconnue "${name}"`)),
            name
        );
        const doc = resolveGenerator(gen, 's').doc;
        drawsWithoutCrash(doc, `palette ${name}`);
        // Même image qu'une palette inconnue quelconque
        const other = resolveGenerator(
            { ...gen, layers: [{ ...gen.layers[0], palette: 'zz' }] },
            's'
        );
        assert.equal(VisualSeed.renderSVG('s', doc), VisualSeed.renderSVG('s', other.doc), name);
    }
});

test('R1 : nom hérité comme engineVersion : signalé, moteur par défaut', () => {
    for (const name of INHERITED) {
        assert.ok(
            issuesOf({ ...base(), engineVersion: name }).some(i => i.startsWith('engineVersion')),
            name
        );
        const doc = { engineVersion: name, layers: [{ id: 'fond', density: 3 }] };
        drawsWithoutCrash(doc, `engineVersion ${name}`);
        drawsWithoutCrash({ layers: [{ id: 'fond', density: 3, engineVersion: name }] }, name);
    }
});

test('R1 : nom hérité comme forme : signalé, dessiné sans planter', () => {
    for (const name of INHERITED) {
        const gen = { ...base(), showcase: [{ seed: 's' }] };
        gen.layers[0].shapes = JSON.parse(`{"circles": {"usage": 1}, "${name}": {"usage": 1}}`);
        assert.ok(issuesOf(gen).length > 0, name);
        drawsWithoutCrash({ layers: gen.layers }, `forme ${name}`);
    }
});

test('R1 : valeur d’axe héritée absente d’un map ou d’une table : signalée, dessinée', () => {
    for (const name of INHERITED) {
        const gen = {
            ...base(),
            axes: {
                a: { label: 'a', values: [name, 'x'] },
                b: { label: 'b', values: [name, 'x'] },
                c: { label: 'c', values: ['x'] },
            },
            layers: [
                {
                    id: 'fond',
                    density: { $axis: 'a', map: { x: 3 } },
                    palette: { $axis: 'b', from: 'palettes' },
                    layerFill: { $axis: 'c', from: 'couleurs', field: name },
                },
            ],
            defs: { palettes: { x: 'nuit' }, couleurs: { x: { autre: 'accent' } } },
        };
        const issues = issuesOf(gen).join(' | ');
        assert.ok(issues.includes(`valeur "${name}" absente d'un map`), `${name} : ${issues}`);
        assert.ok(issues.includes(`valeur "${name}" absente de defs.palettes`), issues);
        assert.ok(issues.includes(`defs.couleurs.x : champ "${name}" manquant`), issues);
        for (const v of [name, 'x']) {
            let doc;
            assert.doesNotThrow(() => ({ doc } = resolveGenerator(gen, 's', { a: v, b: v })));
            if (v === name) {
                assert.equal(doc.layers[0].density, undefined, name);
                assert.equal(doc.layers[0].palette, undefined, name);
            }
            assert.equal(doc.layers[0].layerFill, undefined, name);
            drawsWithoutCrash(doc, `valeur ${v}`);
        }
        // Table au nom hérité : signalée comme absente
        const table = structuredClone(gen);
        table.layers[0].palette = { $axis: 'b', from: name };
        assert.ok(
            issuesOf(table).some(i => i.includes(`defs.${name} introuvable`)),
            name
        );
        assert.doesNotThrow(() => resolveGenerator(table, 's'), name);
    }
});

test('R1 : axe au nom hérité non déclaré, ou imposé par la vitrine : signalé sans planter', () => {
    for (const name of ['toString', 'hasOwnProperty']) {
        const gen = { ...base(), layers: [{ id: 'fond', density: { $axis: name } }] };
        assert.ok(issuesOf(gen).some(i => i.includes(`axe "${name}" référencé mais non déclaré`)));
        assert.doesNotThrow(() => resolveGenerator(gen, 's'), name);
        const vitrine = {
            ...base(),
            axes: {
                a: { label: 'a', values: ['x'], patches: { x: { fond: { density: 4 } } } },
            },
            showcase: [{ seed: 's', axes: { [name]: 'x' } }],
        };
        assert.ok(
            issuesOf(vitrine).some(i => i.includes(`axe "${name}" inconnu`)),
            name
        );
        // Un axe déclaré n'est jamais lu dans les valeurs imposées par héritage
        const imposed = { ...base(), axes: { [name]: { label: name, values: ['x'] } } };
        imposed.layers[0].density = { $axis: name, map: { x: 4 } };
        assert.equal(resolveGenerator(imposed, 's', {}).doc.layers[0].density, 4, name);
    }
});

test('R1 : axe sans values ni range, ou au domaine mal formé : signalé sans planter', () => {
    for (const axis of [
        { label: 'a' },
        { label: 'a', values: null },
        { label: 'a', range: null },
        { label: 'a', range: 'x' },
    ]) {
        const gen = { ...base(), axes: { a: axis } };
        gen.layers[0].density = { $axis: 'a', map: { x: 4 } };
        const issues = issuesOf(gen).join(' | ');
        assert.ok(/axe "a" : (ni values ni range|aucune valeur|min doit)/.test(issues), issues);
        assert.doesNotThrow(() => resolveGenerator(gen, 's'), JSON.stringify(axis));
    }
});

test('F3 : valeur d’axe ni chaîne ni nombre, valeur de vitrine hors plage : signalées', () => {
    const payload = '</script><script>alert(1)</script>';
    const gen = {
        ...base(),
        axes: {
            a: { label: 'a', values: ['x', { x: payload }], patches: { x: {} } },
            b: { label: 'b', values: [[payload], true, null], patches: {} },
            c: {
                label: 'c',
                range: { min: 1, max: 9 },
                targets: [{ layer: 'fond', path: 'density' }],
            },
        },
        showcase: [
            { seed: 's1', axes: { c: { x: payload } } },
            { seed: 's2', axes: { c: 12 } },
            { seed: 's3', axes: { c: '5' } },
            { seed: 's4', axes: { c: 9 } },
        ],
    };
    const fr = issuesOf(gen).join(' | ');
    for (const axis of ['a', 'b'])
        assert.ok(
            fr.includes(`axe "${axis}" : chaque valeur doit être une chaîne ou un nombre`),
            fr
        );
    for (const n of [1, 2, 3])
        assert.ok(fr.includes(`vitrine ${n} : la valeur de "c" doit être un nombre de 1 à 9`), fr);
    assert.ok(!fr.includes('vitrine 4 : la valeur'), fr);
    const en = issuesOf(gen, 'en').join(' | ');
    assert.ok(en.includes('axis "a": each value must be a string or a number'), en);
    assert.ok(en.includes('showcase 1: the value of "c" must be a number from 1 to 9'), en);
});

test('F5 : identifiant « index » signalé (c’est le nom de la liste des galeries)', () => {
    const gen = { ...base(), id: 'index' };
    assert.ok(issuesOf(gen).some(i => i.startsWith('id "index" réservé')));
    assert.ok(issuesOf(gen, 'en').some(i => i.startsWith('id "index" is reserved')));
    assert.deepEqual(issuesOf({ ...base(), id: 'index-2' }), []);
});

test('validateur : un générateur sain reste valide (poids nul permis, pas facultatif)', () => {
    const gen = {
        ...base(),
        axes: {
            a: { label: 'a', values: { v: 0, w: 2 }, patches: { v: { fond: { density: 4 } } } },
            c: {
                label: 'c',
                range: { min: 1, max: 9 },
                targets: [{ layer: 'fond', path: 'density' }],
            },
        },
    };
    assert.deepEqual(validateGenerator(gen, { locale: 'fr' }), []);
});
