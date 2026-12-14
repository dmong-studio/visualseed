// Format générateur : validation, résolution des axes, indépendance des axes,
// et capacités v2 utilisées par les générateurs (seedFrom, sizeField, jitter).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VisualSeed } from '../js/VisualSeed.js';
import {
    resolveGenerator,
    validateGenerator,
    axisSamples,
    pickAxes,
    isPaletteAxis,
    toPatchForm,
    pickGenerator,
} from '../js/generator.js';
import { LOCALES } from '../js/i18n.js';
import { makeCanvas, hashLog } from './mock-canvas.mjs';

const root = new URL('../', import.meta.url);
const load = id => JSON.parse(readFileSync(new URL(`generators/${id}.json`, root), 'utf8'));
const ids = JSON.parse(readFileSync(new URL('generators/index.json', root), 'utf8'));

const offscreen = [];
VisualSeed.createCanvas = (w, h) => {
    const c = makeCanvas(w, h);
    offscreen.push(c);
    return c;
};

test('chaque générateur publié est valide', () => {
    assert.ok(ids.length > 0);
    for (const id of ids) assert.deepEqual(validateGenerator(load(id)), [], id);
});

test('chaque générateur publié indique la langue de ses textes', () => {
    for (const id of ids) assert.ok(LOCALES.includes(load(id).lang), `${id} : lang`);
});

const faulty = {
    id: 'x',
    title: 'X',
    lang: 'fr',
    engineVersion: 2,
    axes: { a: { label: 'A', values: ['u', 'v'] }, mort: { label: 'M', values: [1] } },
    layers: [
        {
            id: 'l',
            shapes: { triangle: {} },
            density: { $axis: 'a', map: { u: 3 } },
            palette: { $axis: 'inconnu' },
        },
        { id: 'l', seedFrom: 'nulle-part' },
    ],
};

test('le validateur signale les erreurs courantes', () => {
    const issues = validateGenerator(faulty, { locale: 'fr' });
    const has = s => issues.some(i => i.includes(s));
    assert.ok(has('dupliqués'));
    assert.ok(has('seedFrom'));
    assert.ok(has('"inconnu" référencé'));
    assert.ok(has('"mort" déclaré mais jamais utilisé'));
    assert.ok(has('valeur "v" absente'));
    assert.ok(has('forme inconnue "triangle"'));
});

test('le validateur répond dans la langue demandée, avec les mêmes problèmes', () => {
    const fr = validateGenerator(faulty, { locale: 'fr' });
    const en = validateGenerator(faulty, { locale: 'en' });
    assert.equal(en.length, fr.length);
    const has = s => en.some(i => i.includes(s));
    assert.ok(has('duplicate layer ids: l, l'));
    assert.ok(has('layer "l": unknown seedFrom "nulle-part"'));
    assert.ok(has('axis "inconnu" is referenced but not declared'));
    assert.ok(has('axis "mort" is declared but never used'));
    assert.ok(has('axis "a": value "v" missing from a map'));
    assert.ok(has('a=u: unknown shape "triangle"'));
    assert.ok(!en.some(i => fr.includes(i)), 'aucun message laissé en français');
});

test('le validateur exige lang parmi les langues connues', () => {
    // Sans ses traductions : changer lang ne doit relever que lang
    const gen = { ...load('herbier') };
    delete gen.i18n;
    gen.axes = Object.fromEntries(
        Object.entries(gen.axes).map(([name, { i18n, ...axis }]) => [name, axis])
    );
    gen.showcase = gen.showcase.map(({ i18n, ...item }) => item);
    assert.deepEqual(validateGenerator(gen), []);
    delete gen.lang;
    assert.deepEqual(validateGenerator(gen, { locale: 'fr' }), [
        'lang manquant : langue des textes du générateur (fr, en)',
    ]);
    assert.deepEqual(validateGenerator(gen, { locale: 'en' }), [
        'missing lang: language of the generator texts (fr, en)',
    ]);
    assert.deepEqual(validateGenerator({ ...gen, lang: 'de' }, { locale: 'fr' }), [
        'lang "de" inconnu (fr, en)',
    ]);
    assert.deepEqual(validateGenerator({ ...gen, lang: 'en' }), []);
});

test('le validateur refuse les options de trait, de contour, de lueur, de dégradé et de grille mal formées', () => {
    const gen = layer => ({
        id: 'x',
        title: 'X',
        lang: 'fr',
        engineVersion: 2,
        layers: [{ id: 'l', ...layer }],
        showcase: [{ seed: 's' }],
    });
    const faultyLayer = {
        lineDash: [4, -2],
        lineCap: 'pointu',
        outlineColor: 'rouge',
        outlineShade: 2,
        gridJitter: { min: -0.1, max: 0.5 },
        shadowBlur: -1,
        shadowOffset: 'loin',
        shadowColor: 'lumière',
        outlineShadow: 'non',
        layerGradient: {
            type: 'conic',
            center: 'milieu',
            radius: -5,
            stops: [{ at: 1.5, color: 'accent', opacity: 2 }, 'x'],
        },
    };
    const fr = validateGenerator(gen(faultyLayer), { locale: 'fr' });
    const expected = [
        'lineDash : liste de longueurs positives ou nulles attendue',
        'lineCap inconnu "pointu" (butt, round, square)',
        'outlineColor : couleur non reconnue "rouge"',
        "outlineShade : 2 hors de l'intervalle [-1, 1]",
        "gridJitter : -0.1 hors de l'intervalle [0, 1]",
        'shadowBlur : -1 doit être supérieur ou égal à 0',
        'shadowOffset : nombre ou { "x", "y" } attendu, reçu "loin"',
        'shadowColor : couleur non reconnue "lumière" (attendu : background, accent, foreground, base, fill',
        'outlineShadow : true ou false attendu, reçu "non"',
        'layerGradient.type inconnu "conic" (linear, radial)',
        'layerGradient.center : "origin" ou { "x", "y" } attendu, reçu "milieu"',
        'layerGradient.radius : -5 doit être supérieur ou égal à 0',
        "layerGradient.stops[0].at : 1.5 hors de l'intervalle [0, 1]",
        "layerGradient.stops[0].opacity : 2 hors de l'intervalle [0, 1]",
        'layerGradient.stops[1] : objet attendu',
    ];
    for (const s of expected)
        assert.ok(
            fr.some(i => i.startsWith('vitrine 1 : calque "l" : ') && i.includes(s)),
            `${s}\n${fr.join('\n')}`
        );
    assert.equal(fr.length, expected.length, fr.join('\n'));
    const en = validateGenerator(gen(faultyLayer), { locale: 'en' });
    assert.equal(en.length, fr.length);
    assert.ok(
        en.every(i => i.startsWith('showcase 1: layer "l": ')),
        en.join('\n')
    );
    assert.deepEqual(
        validateGenerator(gen({ layerGradient: { type: 'linear' } }), { locale: 'en' }),
        [
            'showcase 1: layer "l": layerGradient.stops: non-empty list of stops expected, e.g. [{ "at": 0, "color": "accent" }]',
        ]
    );

    // Formes valides, choix compris
    const valid = gen({
        lineDash: [
            [8, 4],
            [0, 6],
        ],
        lineCap: { round: 1, butt: 1 },
        outlineColor: 'base',
        outlineShade: { min: -0.5, max: 0 },
        gridJitter: 0.2,
        shadowBlur: 8,
        shadowOffset: { x: 0, y: 2 },
        shadowColor: 'fill',
        outlineShadow: [true, false],
        layerGradient: {
            type: 'radial',
            center: 'origin',
            radius: 120,
            stops: [
                { at: 0, color: 'hsl(200, 50%, 50%)', opacity: 0.5 },
                { at: 1, color: '#fff0' },
            ],
        },
    });
    assert.deepEqual(validateGenerator(valid), []);
    assert.deepEqual(validateGenerator(gen({ lineDash: [] })), [], 'trait plein');
});

test('axes de palette : leurs valeurs sont des palettes du moteur qui règlent la palette', () => {
    // Lien par placeholder ("palette": { "$axis": "palette" })
    assert.equal(isPaletteAxis(load('constellation'), 'palette'), true);
    assert.equal(isPaletteAxis(load('herbier'), 'palette'), true);
    // Lien par patches (format du Labo)
    assert.equal(isPaletteAxis(load('abstract-disco'), 'palette'), true);
    // Axes mixtes : noms d'auteur, pas des palettes du moteur
    const manifesto = load('manifesto');
    assert.equal(manifesto.axes.palette.label, 'Palette');
    assert.equal(isPaletteAxis(manifesto, 'palette'), false);
    const herbier = load('herbier');
    assert.deepEqual(axisSamples(herbier.axes.vent), ['calme', 'brise', 'tempete']);
    assert.equal(isPaletteAxis(herbier, 'vent'), false, '« tempete » est un vent, pas la palette');
    assert.equal(isPaletteAxis(load('newsprint'), 'encre'), false);
    // Axe continu, axe inexistant
    assert.equal(isPaletteAxis(load('constellation'), 'densite'), false);
    assert.equal(isPaletteAxis(load('constellation'), 'absent'), false);
    // Même réponse une fois converti au format Labo
    assert.equal(isPaletteAxis(toPatchForm(load('constellation')), 'palette'), true);
    assert.equal(isPaletteAxis(toPatchForm(herbier), 'vent'), false);
});

test('axes de palette : lien par target, et valeurs de palette qui ne règlent pas la palette', () => {
    const base = { id: 'p', title: 'P', lang: 'fr', engineVersion: 2 };
    const byTarget = {
        ...base,
        layers: [{ id: 'fond', palette: 'aube' }],
        axes: {
            ton: {
                label: 'Ton',
                values: ['nuit', 'jade'],
                targets: [{ layer: 'fond', path: 'palette' }],
            },
        },
    };
    assert.deepEqual(validateGenerator(byTarget), []);
    assert.equal(isPaletteAxis(byTarget, 'ton'), true);
    // Valeurs qui sont des noms de palettes, mais qui choisissent une densité
    const notPalette = {
        ...base,
        layers: [
            { id: 'fond', palette: 'aube', density: { $axis: 'ton', map: { nuit: 3, jade: 9 } } },
        ],
        axes: { ton: { label: 'Ton', values: ['nuit', 'jade'] } },
    };
    assert.deepEqual(validateGenerator(notPalette), []);
    assert.equal(isPaletteAxis(notPalette, 'ton'), false);
    // Palette tirée d'une table : la valeur de l'axe n'est pas la palette dessinée
    const viaTable = {
        ...base,
        defs: { tons: { nuit: 'aube', jade: 'aube' } },
        layers: [{ id: 'fond', palette: { $axis: 'ton', from: 'tons' } }],
        axes: { ton: { label: 'Ton', values: ['nuit', 'jade'] } },
    };
    assert.equal(isPaletteAxis(viaTable, 'ton'), false);
});

test('résolution déterministe, axes tirés selon la graine', () => {
    const gen = load('newsprint');
    assert.deepEqual(resolveGenerator(gen, 's1'), resolveGenerator(gen, 's1'));
    // Sur assez de graines, toutes les valeurs de l'axe sortent
    const seen = new Set(Array.from({ length: 400 }, (_, i) => pickAxes(gen, `g${i}`).encre));
    assert.deepEqual([...seen].sort(), axisSamples(gen.axes.encre).sort());
});

test('v2 : les dimensions sont proportionnelles à la taille du canvas', () => {
    const opts = {
        engineVersion: 2,
        density: 6,
        shapes: { circles: { usage: 1 } },
        styles: { fill: true },
        lineWidth: 3,
    };
    const small = makeCanvas(600, 375),
        big = makeCanvas(1200, 750);
    VisualSeed.draw(small, 's', opts);
    VisualSeed.draw(big, 's', opts);
    const radii = c => c.log.filter(e => e.op === 'arc').map(e => Number(e.args[2]));
    radii(small).forEach((r, i) => assert.ok(Math.abs(radii(big)[i] - 2 * r) < 1e-4));
    const width = c => Number(c.log.find(e => e.op === 'lineWidth=').args[0]);
    assert.equal(width(big), 2 * width(small));
});

test('imposer un axe ne modifie que les calques qui en dépendent', () => {
    const gen = load('newsprint');
    const a = resolveGenerator(gen, 's', { titres: 'sans' }).doc;
    const b = resolveGenerator(gen, 's', { titres: 'blocs' }).doc;
    assert.deepEqual(a.layers[0], b.layers[0]); // trame
    assert.deepEqual(a.layers[1], b.layers[1]); // repérage
    assert.notDeepEqual(a.layers[2], b.layers[2]); // titres
});

test("échantillons d'axe : valeurs discrètes et plages", () => {
    assert.deepEqual(axisSamples({ values: { a: 1, b: 2 } }), ['a', 'b']);
    assert.deepEqual(axisSamples({ values: { 0: 1, 45: 1 } }), [0, 45]);
    assert.deepEqual(axisSamples({ range: { min: 3, max: 8, step: 1 }, samples: 4 }), [3, 5, 6, 8]);
});

test('seedFrom : le calque de repérage reprend exactement les formes de la trame', () => {
    const gen = load('newsprint');
    const { doc } = resolveGenerator(gen, 'r', {
        reperage: 'aucun',
        encre: 'noir',
        titres: 'sans',
    });
    doc.layers[1].presence = 100; // forcer le dessin du repérage, sans décalage
    offscreen.length = 0;
    VisualSeed.render(makeCanvas(), 'r', doc);
    const arcs = c => c.log.filter(e => e.op === 'arc').map(e => e.args.join(','));
    assert.ok(arcs(offscreen[0]).length > 50);
    assert.deepEqual(arcs(offscreen[1]), arcs(offscreen[0]));
});

test('sizeField linéaire : la taille croît dans la direction du dégradé', () => {
    const c = makeCanvas();
    VisualSeed.draw(c, 's', {
        engineVersion: 2,
        density: 20,
        layoutModes: { 'orthogonal-grid': 100 },
        gridCols: 10,
        gridRows: 10,
        shapes: { discs: { usage: 1, sizeSmall: 0, sizeMedium: 100, sizeLarge: 0, jitter: 0 } },
        sizeField: { type: 'linear', angle: 0, min: 0.1, max: 1 },
    });
    const arcs = c.log
        .filter(e => e.op === 'arc')
        .map(e => ({ x: Number(e.args[0]), r: Number(e.args[2]) }));
    const left = arcs.filter(a => a.x < 100),
        right = arcs.filter(a => a.x > 500);
    assert.ok(Math.max(...left.map(a => a.r)) < Math.min(...right.map(a => a.r)));
});

test('jitter 0 : toutes les formes ont la même taille', () => {
    const c = makeCanvas();
    VisualSeed.draw(c, 's', {
        engineVersion: 2,
        density: 5,
        shapes: { discs: { usage: 1, sizeSmall: 0, sizeMedium: 100, sizeLarge: 0, jitter: 0 } },
    });
    const radii = new Set(c.log.filter(e => e.op === 'arc').map(e => e.args[2]));
    assert.equal(radii.size, 1);
});

// Liste figée : un changement de tirage changerait les pochettes déjà attribuées par
// pickGenerator.
const PICK_IDS = [
    'manifesto',
    'skyline',
    'synthwave',
    'origami',
    'rayons',
    'feux-d-artifice',
    'kaleidoscope',
    'foret-fractale',
].map(id => ({ id }));

test('pickGenerator : tirage figé', () => {
    const expected = [
        ['Night Drive', 'feux-d-artifice'],
        ['Rainy Day Mix', 'rayons'],
        ['Morning Pages', 'kaleidoscope'],
        ['Field Recordings', 'foret-fractale'],
        ['/blog/understanding-recursion', 'feux-d-artifice'],
        ['episode-12', 'kaleidoscope'],
        ['', 'manifesto'],
        [42, 'skyline'],
    ];
    for (const [seed, id] of expected) assert.equal(pickGenerator(PICK_IDS, seed).id, id, seed);
    // Graine absente : la chaîne vide
    assert.equal(pickGenerator(PICK_IDS, null).id, 'manifesto');
    assert.equal(pickGenerator(PICK_IDS, undefined).id, 'manifesto');
});

test('pickGenerator : générateur choisi, liste vide, ordre de la liste', () => {
    assert.equal(pickGenerator(PICK_IDS, 'Night Drive', 'skyline').id, 'skyline');
    assert.equal(pickGenerator(PICK_IDS, 'Night Drive', 'inconnu').id, 'feux-d-artifice');
    assert.equal(pickGenerator(PICK_IDS, 'Night Drive', '').id, 'feux-d-artifice');
    assert.equal(pickGenerator([], 'Night Drive'), null);
    const reversed = [...PICK_IDS].reverse();
    for (let i = 0; i < 200; i++)
        assert.equal(pickGenerator(reversed, `s${i}`), pickGenerator(PICK_IDS, `s${i}`));
});

test("pickGenerator : retirer un générateur ne change que les graines qu'il gagnait", () => {
    const all = ids.map(id => ({ id }));
    const removed = all.find(g => g.id === 'skyline');
    const others = all.filter(g => g !== removed);
    let won = 0;
    for (let i = 0; i < 2000; i++) {
        const seed = `graine-${i}`;
        const before = pickGenerator(all, seed);
        const after = pickGenerator(others, seed);
        if (before === removed) won++;
        else assert.equal(after, before, seed);
    }
    assert.ok(won > 0, 'skyline gagne quelques graines');
});

test('les vitrines des générateurs se rendent sans erreur', () => {
    for (const id of ids) {
        const gen = load(id);
        for (const s of gen.showcase) {
            const c = makeCanvas();
            const { doc } = resolveGenerator(gen, s.seed, s.axes);
            VisualSeed.render(c, s.seed, doc);
            assert.ok(
                c.log.some(e => e.op === 'drawImage'),
                `${id} / ${s.seed}`
            );
            assert.match(hashLog(c.log), /^[0-9a-f]{12}$/);
        }
    }
});
