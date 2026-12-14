// Plafonds de coût (axe A4, 20 novembre 2026 ; engine/limits.js) : le moteur ramène une valeur
// au plafond et une valeur non finie au défaut, le validateur signale le dépassement avant de
// résoudre un document, et aucune des 58 galeries n'approche des plafonds. Les cas de la
// revérification (R2) qui faisaient planter Node tournent dans un processus à 512 Mo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { LIMITS, capNumber, utf8Bytes } from '../js/engine/limits.js';
import { VisualSeed } from '../js/VisualSeed.js';
import {
    validateGenerator,
    costIssues,
    structureIssues,
    axisSamples,
    resolveGenerator,
    maxShapesOf,
} from '../js/generator.js';
import { makeCanvas, hashLog } from './mock-canvas.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
VisualSeed.createCanvas = (w, h) => makeCanvas(w, h);

const svg = (layers, seed = 's') =>
    VisualSeed.renderSVG(
        seed,
        { engineVersion: 2, layers },
        { width: 600, height: 375, textures: false }
    );
const png = (layers, seed = 's') => {
    const canvas = makeCanvas(600, 375);
    VisualSeed.render(canvas, seed, { engineVersion: 2, layers });
    return hashLog(canvas.getContext('2d') && canvas.log);
};
/** Même image en SVG et en PNG (canvas simulé) pour deux listes de calques. */
const sameImage = (a, b, label) => {
    assert.equal(svg(a), svg(b), `SVG : ${label}`);
    assert.equal(png(a), png(b), `PNG : ${label}`);
};
const gen = (layers, axes = {}) => ({
    id: 'cout',
    lang: 'fr',
    title: 'Coût',
    engineVersion: 2,
    layers,
    axes,
});

test('plafonds : valeurs, capNumber, taille UTF-8', () => {
    assert.deepEqual(
        { ...LIMITS },
        {
            density: 2000,
            shapes: 20000,
            layers: 50,
            axes: 30,
            axisValues: 200,
            samples: 50,
            rangeBound: 1e6,
            noiseScale: 100,
            lineDash: 64,
            gradientStops: 64,
            jsonBytes: 2097152,
        }
    );
    assert.ok(Object.isFrozen(LIMITS));
    assert.equal(capNumber(5, 10, 1), 5);
    assert.equal(capNumber(50, 10, 1), 10);
    assert.equal(capNumber(-5, 10, 1, 0), 0);
    for (const v of [NaN, Infinity, -Infinity, '5', null, undefined, {}])
        assert.equal(capNumber(v, 10, 1), 1, String(v));
    assert.equal(utf8Bytes('aé€😀'), 1 + 2 + 3 + 4);
});

test('aucune des 58 galeries ne dépasse un plafond', async () => {
    const files = (await readdir(join(root, 'generators'))).filter(f => f !== 'index.json');
    assert.equal(files.length, 58);
    for (const f of files) {
        const g = JSON.parse(await readFile(join(root, 'generators', f), 'utf8'));
        assert.deepEqual(structureIssues(g), [], f);
        assert.deepEqual(costIssues(g), [], f);
        const issues = validateGenerator(g, { locale: 'fr' });
        assert.ok(!issues.some(m => m.includes('plafond')), `${f} : ${issues.join(' | ')}`);
    }
});

test('moteur : densité au-delà du plafond dessinée au plafond, non finie au défaut', () => {
    const layer = density => [{ id: 'fond', palette: 'nuit', density }];
    sameImage(layer(1e6), layer(LIMITS.density), 'densité 1e6');
    sameImage(layer(1e308), layer(LIMITS.density), 'densité 1e308');
    // Choix pondéré ou plage : la valeur tirée est plafonnée
    sameImage(layer({ min: 1e6, max: 1e7 }), layer(LIMITS.density), 'plage de densités');
    for (const v of [Infinity, -Infinity, NaN]) sameImage(layer(v), layer(5), `densité ${v}`);
    // Sous le plafond, rien ne change (une densité de 1999 n'est pas celle de 2000)
    assert.notEqual(svg(layer(1999)), svg(layer(LIMITS.density)));
});

test('moteur : 50 calques au plus, les suivants ne sont pas dessinés', () => {
    const layers = n => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, density: 1 }));
    sameImage(layers(LIMITS.layers + 30), layers(LIMITS.layers), '80 calques');
    assert.notEqual(svg(layers(LIMITS.layers - 1)), svg(layers(LIMITS.layers)));
});

test('moteur : 20 000 formes par image au plus, partagées par les calques dans leur ordre', () => {
    const layer = (id, density) => ({ id, palette: 'nuit', density });
    const stats = layers =>
        VisualSeed.render(makeCanvas(600, 375), 's', { engineVersion: 2, layers });
    // Trois calques à densité 2000 : 30 000 formes demandées, 20 000 dessinées
    const three = [layer('a', 2000), layer('b', 2000), layer('c', 2000)];
    assert.deepEqual(stats(three), { requested: 30000, drawn: LIMITS.shapes });
    // Le troisième calque n'a plus de formes : même image qu'avec une densité nulle
    sameImage(three, [layer('a', 2000), layer('b', 2000), layer('c', 0)], 'troisième calque vide');
    // 50 calques à densité 2000 : 500 000 demandées, 20 000 dessinées
    const fifty = Array.from({ length: LIMITS.layers }, (_, i) => layer(`c${i}`, 2000));
    assert.deepEqual(stats(fifty), { requested: 500000, drawn: LIMITS.shapes });
    // Sous le plafond (15 calques à densité 160, comme Pluie et Pointillisme réunis) : tout est dessiné
    const fifteen = Array.from({ length: 15 }, (_, i) => layer(`c${i}`, 160));
    assert.deepEqual(stats(fifteen), { requested: 12000, drawn: 12000 });

    // Calque coupé : les mêmes formes que le calque entier, sans les dernières (la disposition
    // en grille garde le nombre demandé)
    const ops = maxShapes => {
        const canvas = makeCanvas(600, 375);
        const out = VisualSeed.draw(
            canvas,
            's',
            { engineVersion: 2, density: 2000, layoutModes: { grid: 1 }, gridCols: 40 },
            { maxShapes }
        );
        return { out, ops: canvas.log.map(e => `${e.op}(${e.args.join(',')})`) };
    };
    const full = ops(undefined);
    const cut = ops(4000);
    assert.deepEqual(full.out, { requested: 10000, drawn: 10000 });
    assert.deepEqual(cut.out, { requested: 10000, drawn: 4000 });
    const shared = cut.ops.slice(0, -1); // sans le restore() final
    assert.deepEqual(full.ops.slice(0, shared.length), shared);
    assert.ok(full.ops.length > cut.ops.length * 2);
    // Budget épuisé ou négatif : aucune forme ; illisible ou sans borne : le plafond
    for (const v of [0, -5, -Infinity]) assert.equal(ops(v).out.drawn, 0, String(v));
    for (const v of [NaN, Infinity, 1e9]) assert.equal(ops(v).out.drawn, 10000, String(v));
    const one = VisualSeed.draw(
        makeCanvas(600, 375),
        's',
        { engineVersion: 2, density: 2000 },
        {
            maxShapes: 1e9,
        }
    );
    assert.ok(one.drawn <= LIMITS.shapes);
});

test('moteur : bruit, pointillés et arrêts de dégradé plafonnés', () => {
    const noise = scale => [
        { id: 'fond', density: 30, sizeField: { type: 'noise', scale, min: 0.2, max: 1.2 } },
    ];
    sameImage(noise(30000), noise(LIMITS.noiseScale), 'bruit 30 000');
    sameImage(noise(Infinity), noise(3), 'bruit infini : fréquence par défaut');
    const dash = list => [{ id: 'fond', density: 20, lineWidth: 2, lineDash: list }];
    const long = Array.from({ length: 1000 }, (_, i) => 1 + (i % 7));
    sameImage(dash(long), dash(long.slice(0, LIMITS.lineDash)), 'pointillés de 1000 nombres');
    sameImage(dash([4, Infinity]), dash(null), 'pointillés non finis : trait plein');
    const gradient = stops => [
        { id: 'fond', density: 2, layerGradient: { type: 'linear', stops } },
    ];
    const stops = Array.from({ length: 300 }, (_, i) => ({
        at: i / 300,
        color: i % 2 ? 'accent' : 'base',
    }));
    sameImage(gradient(stops), gradient(stops.slice(0, LIMITS.gradientStops)), '300 arrêts');
});

test('axisSamples : 50 échantillons au plus', () => {
    const axis = samples => ({ range: { min: 0, max: 1 }, samples });
    assert.equal(axisSamples(axis(1e8)).length, LIMITS.samples);
    assert.equal(axisSamples(axis(7)).length, 7);
    assert.deepEqual(axisSamples(axis(NaN)), []);
});

test('validateur : plafonds signalés avant de résoudre le moindre document', () => {
    const many = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`v${i}`, 1]));
    const axis = values => ({ label: 'A', values, patches: {} });
    const cases = [
        [
            gen(Array.from({ length: 51 }, (_, i) => ({ id: `c${i}` }))),
            '51 calques, au plus 50 (plafond de coût)',
        ],
        [
            gen(
                [{ id: 'f' }],
                Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`a${i}`, axis({ x: 1 })]))
            ),
            '31 axes, au plus 30',
        ],
        [gen([{ id: 'f' }], { a: axis(many(201)) }), 'axe "a" : 201 valeurs, au plus 200'],
        [
            gen([{ id: 'f' }], {
                a: { label: 'A', values: Array.from({ length: 201 }, (_, i) => i) },
            }),
            'axe "a" : 201 valeurs',
        ],
        [
            gen([{ id: 'f' }], { p: { label: 'P', range: { min: 0, max: 1 }, samples: 51 } }),
            'axe "p" : samples 51, au plus 50',
        ],
        [
            gen([{ id: 'f' }], { p: { label: 'P', range: { min: -1e308, max: 1e308 } } }),
            'axe "p" : min -1e+308 hors de [-1000000, 1000000]',
        ],
        [
            gen([{ id: 'f', origin: 'x'.repeat(LIMITS.jsonBytes) }]),
            'générateur trop gros : 2049 Ko, au plus 2048 Ko',
        ],
    ];
    for (const [g, expected] of cases) {
        const issues = validateGenerator(g, { locale: 'fr' });
        assert.ok(
            issues.some(m => m.includes(expected)),
            `${expected} → ${issues.join(' | ')}`
        );
        // Rien d'autre n'est contrôlé : aucun document résolu (ni « axe déclaré mais jamais utilisé »)
        assert.ok(
            issues.every(m => /plafond|trop gros/.test(m)),
            issues.join(' | ')
        );
    }
    const en = validateGenerator(cases[2][0], { locale: 'en' });
    assert.ok(en.includes('axis "a": 201 values, at most 200 (cost cap)'), en.join(' | '));
});

test("validateur : plafonds d'un calque (densité, bruit, pointillés, dégradé), y compris dans le document de base", () => {
    const issues = validateGenerator(
        gen([
            {
                id: 'f',
                density: { min: 1, max: 5000 },
                sizeField: { type: 'noise', scale: 300 },
                lineDash: Array.from({ length: 65 }, () => 2),
                layerGradient: {
                    stops: Array.from({ length: 65 }, (_, i) => ({ at: i / 65, color: 'accent' })),
                },
            },
            { id: 'g', density: 'beaucoup' },
        ]),
        { locale: 'fr' }
    );
    const text = issues.join(' | ');
    for (const expected of [
        'document de base : calque "f" : density : 5000 dépasse le plafond de coût (2000) ; le moteur dessine avec 2000',
        'sizeField.scale : 300 dépasse le plafond de coût (100)',
        'lineDash : 65 éléments, au plus 64',
        'layerGradient.stops : 65 éléments, au plus 64',
        'calque "g" : density : nombre attendu, reçu "beaucoup"',
    ])
        assert.ok(text.includes(expected), `${expected} → ${text}`);
});

test("validateur : total de formes d'une image au-delà du plafond", () => {
    const at = densities => densities.map((density, i) => ({ id: `c${i}`, density }));
    const text = layers => validateGenerator(gen(layers), { locale: 'fr' }).join(' | ');
    assert.ok(
        text(at([2000, 2000, 2000])).includes(
            "document de base : jusqu'à 30000 formes dans une image, au plus 20000 (plafond de coût) ; le moteur s'arrête à 20000"
        ),
        text(at([2000, 2000, 2000]))
    );
    // Densité tirée dans une plage : la plus forte compte (3 × 1500 × 5 = 22 500)
    const range = { min: 1, max: 1500 };
    assert.ok(text(at([range, range, range])).includes("jusqu'à 22500 formes"));
    // Exactement au plafond (4 × 1000 × 5), ou sans densité (défaut 5) : rien à signaler
    assert.ok(!text(at([1000, 1000, 1000, 1000])).includes('formes'));
    assert.equal(maxShapesOf(at([1000, 1000, 1000, 1000])), LIMITS.shapes);
    assert.equal(maxShapesOf([{ id: 'f' }, null, { id: 'g', density: 'x' }]), 50);
    // Densité au-delà du plafond comptée au plafond ; calques au-delà du 50e ignorés
    assert.equal(maxShapesOf(at([1e9])), LIMITS.density * 5);
    assert.equal(maxShapesOf(at(Array.from({ length: 80 }, () => 1))), 50 * 5);
    const en = validateGenerator(gen(at([2000, 2000, 2000])), { locale: 'en' }).join(' | ');
    assert.ok(en.includes('up to 30000 shapes in one image, at most 20000 (cost cap)'), en);
});

test('validateur : structure mal formée signalée sans planter', () => {
    const ok = { id: 'x', lang: 'fr', title: 'X', engineVersion: 2 };
    const cases = [
        [null, 'le générateur doit être un objet JSON'],
        [[], 'le générateur doit être un objet JSON'],
        ['texte', 'le générateur doit être un objet JSON'],
        [{ ...ok, layers: 'fond' }, 'layers : liste attendue'],
        [{ ...ok, layers: [null] }, 'layers[0] : objet attendu'],
        [{ ...ok, layers: [5, { id: 'b' }] }, 'layers[0] : objet attendu'],
        [{ ...ok, layers: [{ $axis: 'a' }] }, 'layers[0] : objet attendu'],
        [{ ...ok, layers: [{ id: 'f' }], axes: [] }, 'axes : objet attendu'],
        [{ ...ok, layers: [{ id: 'f' }], defs: 'x' }, 'defs : objet attendu'],
        [
            {
                ...ok,
                layers: [{ id: 'f' }],
                axes: { a: { label: 'A', values: ['v'], targets: { layer: 'f' } } },
            },
            'axes.a.targets : liste attendue',
        ],
        [
            {
                ...ok,
                layers: [{ id: 'f' }],
                axes: { a: { label: 'A', values: ['v'], targets: [null] } },
            },
            'axes.a.targets[0] : objet attendu',
        ],
        [
            {
                ...ok,
                layers: [{ id: 'f' }],
                axes: { a: { label: 'A', values: ['v'], patches: [] } },
            },
            'axes.a.patches : objet attendu',
        ],
        [
            {
                ...ok,
                layers: [{ id: 'f' }],
                axes: { a: { label: 'A', values: ['v'], patches: { v: null } } },
            },
            'axes.a.patches.v : objet attendu',
        ],
        [
            {
                ...ok,
                layers: [{ id: 'f' }],
                axes: { a: { label: 'A', values: ['v'], patches: { v: { f: 3 } } } },
            },
            'axes.a.patches.v.f : objet attendu',
        ],
        [{ ...ok, layers: [{ id: 'f' }], showcase: {} }, 'showcase : liste attendue'],
        [{ ...ok, layers: [{ id: 'f' }], showcase: [null] }, 'showcase[0] : objet attendu'],
        [
            { ...ok, layers: [{ id: 'f' }], showcase: [{ seed: 'a', axes: 'x' }] },
            'showcase[0].axes : objet attendu',
        ],
    ];
    for (const [g, expected] of cases) {
        let issues;
        assert.doesNotThrow(() => (issues = validateGenerator(g, { locale: 'fr' })), expected);
        assert.ok(
            issues.some(m => m.startsWith(expected)),
            `${expected} → ${issues.join(' | ')}`
        );
    }
    // Les galeries rendues malgré tout (brouillon, page qui dessine sans valider) ne plantent pas
    assert.doesNotThrow(() =>
        resolveGenerator(
            {
                layers: [null, { id: 'f' }],
                axes: { a: { values: ['v'], patches: { v: { f: { density: 2 } } } } },
            },
            's'
        )
    );
});

test('validateur : document de base contrôlé pour un générateur sans axe ni vitrine', () => {
    const issues = validateGenerator(gen([{ id: 'f', shapes: { triangles: { usage: 1 } } }]), {
        locale: 'fr',
    });
    assert.ok(issues.includes('document de base : forme inconnue "triangles"'), issues.join(' | '));
});

// R2 : chaque cas tourne dans un processus Node à 512 Mo ; il doit finir, vite, sans planter
const runCase = name =>
    new Promise(resolve =>
        execFile(
            process.execPath,
            ['--max-old-space-size=512', join(root, 'tests/r2-cases.mjs'), name],
            { timeout: 60000, maxBuffer: 1 << 22 },
            (err, stdout, stderr) => resolve({ err, out: stdout.trim(), stderr })
        )
    );

for (const [name, maxMs, check] of [
    ['density', 15000, r => r.svgBytes < 4e6],
    [
        'hugeRange',
        15000,
        r => r.drawn === 4 && r.issues.some(m => m.includes('hors de [-1000000, 1000000]')),
    ],
    ['noiseScale', 5000, r => r.svgBytes > 0],
    [
        'samples',
        5000,
        r => r.samples === 50 && r.issues.some(m => m.includes('samples 100000000, au plus 50')),
    ],
    [
        'manyValues',
        5000,
        r => r.axes === 1 && r.issues.some(m => m.includes('50000 valeurs, au plus 200')),
    ],
    ['lineDash', 10000, r => r.svgBytes < 1e6],
    ['gradientStops', 10000, r => r.svgBytes < 1e6],
    ['layers', 15000, r => r.issues.some(m => m.includes('2000 calques, au plus 50'))],
    ['shapesTotal', 15000, r => r.svgBytes < 2e6 && r.drawn === 20000],
]) {
    test(`R2 : cas « ${name} » terminé sans planter, à 512 Mo, en moins de ${maxMs / 1000} s`, async () => {
        const { err, out, stderr } = await runCase(name);
        assert.equal(err, null, `${name} : ${err?.message ?? ''} ${stderr.slice(0, 400)}`);
        const result = JSON.parse(out);
        assert.ok(result.ms < maxMs, `${name} : ${result.ms} ms`);
        assert.ok(check(result), `${name} : ${out.slice(0, 400)}`);
    });
}
