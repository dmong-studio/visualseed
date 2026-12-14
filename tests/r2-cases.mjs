// Cas de coût de la revérification du 20 novembre 2026 (R2),
// lancés un par un par tests/limits.test.mjs dans un processus Node à 512 Mo : avant les
// plafonds (engine/limits.js), chacun faisait planter le processus par mémoire épuisée ou
// occupait le validateur plus de 30 s. Usage : node tests/r2-cases.mjs <cas>
// Écrit une ligne JSON : { ms, ... } (durée et ce que le cas a observé).
import {
    resolveGenerator,
    renderGeneratorSVG,
    validateGenerator,
    axisSamples,
    pickAxes,
} from '../js/generator.js';
import { VisualSeed } from '../js/VisualSeed.js';
import { makeCanvas } from './mock-canvas.mjs';

VisualSeed.createCanvas = (w, h) => makeCanvas(w, h);

const gen = (layer, axes = {}) => ({
    id: 'cout',
    lang: 'fr',
    title: 'Coût',
    engineVersion: 2,
    layers: [{ id: 'fond', palette: 'nuit', ...layer }],
    axes,
});
/** Dessine en SVG et en PNG (canvas simulé) ; rend le nombre de formes du SVG. */
const draw = (g, seed = 's', overrides = {}) => {
    const svg = renderGeneratorSVG(g, seed, overrides, {
        width: 600,
        height: 375,
        textures: false,
    });
    const canvas = makeCanvas(600, 375);
    VisualSeed.render(canvas, seed, resolveGenerator(g, seed, overrides).doc);
    return { svgBytes: svg.length };
};
const range = (min, max, extra = {}) => ({
    label: 'Plage',
    range: { min, max },
    ...extra,
    targets: [{ layer: 'fond', path: 'density' }],
});

const CASES = {
    // 5 millions de formes demandées : 10 000 dessinées (2000 × 5)
    density: () => draw(gen({ density: 1e6 })),
    // Densité tirée dans une plage immense : valeur non finie ou au plafond
    hugeRange: () => {
        const g = gen({ density: 5 }, { d: range(-1e308, 1e308) });
        const out = [];
        for (const seed of ['a', 'b', 'c', 'd']) out.push(draw(g, seed).svgBytes);
        return { drawn: out.length, issues: validateGenerator(g, { locale: 'fr' }) };
    },
    // Bruit de fréquence 30 000 : une grille de 900 millions de nœuds, ramenée à 100
    noiseScale: () =>
        draw(gen({ density: 20, sizeField: { type: 'noise', scale: 30000, min: 0.2, max: 1 } })),
    // 1e8 échantillons : le validateur s'arrête aux plafonds, axisSamples s'en tient à 50
    samples: () => {
        const axis = {
            label: 'Plage',
            range: { min: 1, max: 10 },
            samples: 1e8,
            targets: [{ layer: 'fond', path: 'density' }],
        };
        const issues = validateGenerator(gen({ density: 5 }, { d: axis }), { locale: 'fr' });
        return { issues, samples: axisSamples(axis).length };
    },
    // Axe de 50 000 valeurs : refusé par le validateur avant toute résolution
    manyValues: () => {
        const values = Object.fromEntries(Array.from({ length: 50000 }, (_, i) => [`v${i}`, 1]));
        const g = gen({ density: 5 }, { a: { label: 'A', values, patches: {} } });
        return {
            issues: validateGenerator(g, { locale: 'fr' }),
            axes: Object.keys(pickAxes(g, 's')).length,
        };
    },
    // Motif de pointillés d'un million de nombres, dégradé d'un million d'arrêts
    lineDash: () =>
        draw(
            gen({
                density: 20,
                lineWidth: 2,
                lineDash: Array.from({ length: 1e6 }, (_, i) => (i % 2 ? 2 : 4)),
            })
        ),
    gradientStops: () =>
        draw(
            gen({
                density: 2,
                layerGradient: {
                    type: 'linear',
                    stops: Array.from({ length: 1e6 }, (_, i) => ({
                        at: i / 1e6,
                        color: 'accent',
                    })),
                },
            })
        ),
    // 2 000 calques : 50 dessinés
    layers: () => {
        const g = gen({ density: 2 });
        g.layers = Array.from({ length: 2000 }, (_, i) => ({ id: `c${i}`, density: 2 }));
        return { ...draw(g), issues: validateGenerator(g, { locale: 'fr' }) };
    },
    // 50 calques à densité 2000 : 500 000 formes demandées (17 Mo de SVG), 20 000 dessinées
    shapesTotal: () => {
        const g = gen({ density: 2000 });
        g.layers = Array.from({ length: 50 }, (_, i) => ({ id: `c${i}`, density: 2000 }));
        const { drawn } = VisualSeed.render(
            makeCanvas(600, 375),
            's',
            resolveGenerator(g, 's').doc
        );
        return { ...draw(g), drawn };
    },
};

const name = process.argv[2];
const t0 = performance.now();
const result = CASES[name]();
console.log(JSON.stringify({ ms: Math.round(performance.now() - t0), ...result }));
