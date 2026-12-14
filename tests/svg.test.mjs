// Rendu SVG : déterminisme, XML bien formé (58 galeries, rien ne manque), calques comparés au
// rendu canvas, aucun accès à `document`, env.createCanvas rétabli, et sémantique du contexte
// SVG (formes simples, fill puis stroke, pointillés, couleurs, dégradés, textures, ombres,
// modes de composition, identifiants).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VisualSeed } from '../js/VisualSeed.js';
import { env } from '../js/engine/env.js';
import { resolveGenerator, renderGeneratorSVG } from '../js/generator.js';
import { renderLayersSVG, SvgCanvas, num, svgColor } from '../js/engine/svg.js';
import { makeCanvas } from './mock-canvas.mjs';
import { decodePNG, dataURIBytes } from './png-decode.mjs';

const root = new URL('../', import.meta.url);
const load = id => JSON.parse(readFileSync(new URL(`generators/${id}.json`, root), 'utf8'));
const ids = JSON.parse(readFileSync(new URL('generators/index.json', root), 'utf8'));

// Toute lecture de `document` est comptée (il n'existe pas sous Node)
let documentReads = 0;
Object.defineProperty(globalThis, 'document', {
    configurable: true,
    get() {
        documentReads++;
        return undefined;
    },
});

// Canvas « du navigateur » (ici le faux canvas des tests) : le rendu SVG ne doit pas s'en servir
let canvasCalls = 0;
const browserCanvas = (w, h) => {
    canvasCalls++;
    return makeCanvas(w, h);
};
VisualSeed.createCanvas = browserCanvas;

/**
 * Vérifie qu'un texte est du XML bien formé, pour le sous-ensemble que produit le rendu :
 * balises imbriquées, attributs entre guillemets et uniques, entités valides, texte sans « < ».
 * Rend null, ou la description de la première erreur.
 */
function xmlError(xml) {
    const token =
        /<!--[\s\S]*?-->|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*="[^"<]*")*)\s*(\/?)>|[^<]+/gy;
    const entity = /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g;
    const stack = [];
    let m;
    let at = 0;
    while (at < xml.length) {
        token.lastIndex = at;
        m = token.exec(xml);
        if (!m) return `balise mal formée à ${at} : ${xml.slice(at, at + 60)}`;
        at = token.lastIndex;
        const [whole, closing, name, attrs = '', selfClosing] = m;
        if (!name) {
            if (whole.startsWith('<!--')) continue;
            if (whole.replace(entity, '').includes('&')) return `« & » nu : ${whole.slice(0, 60)}`;
            if (stack.length === 0 && whole.trim()) return `texte hors de la racine : ${whole}`;
            continue;
        }
        if (closing) {
            if (stack.pop() !== name) return `fermeture inattendue </${name}>`;
            continue;
        }
        const names = [...attrs.matchAll(/([A-Za-z_][\w:.-]*)="([^"]*)"/g)];
        if (new Set(names.map(n => n[1])).size !== names.length)
            return `attribut répété : <${name}>`;
        for (const [, , value] of names)
            if (value.replace(entity, '').includes('&')) return `« & » nu dans <${name}>`;
        if (!selfClosing) stack.push(name);
        if (stack.length === 0 && !selfClosing) return 'plusieurs racines';
    }
    return stack.length ? `non fermé : <${stack.at(-1)}>` : null;
}

const groups = svg =>
    [...svg.matchAll(/<g ([^>]*)>/g)].map(([, attrs]) =>
        Object.fromEntries([...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].map(a => [a[1], a[2]]))
    );
const count = (svg, tag) => (svg.match(new RegExp(`<${tag}[ >/]`, 'g')) ?? []).length;

/**
 * Rendu SVG d'un dessin fait à la main : un moteur minimal pose un seul calque, « test »,
 * dessiné par paint(ctx) sur 100×100. Rend { svg, missing }.
 */
function drawn(paint) {
    const engine = {
        draw: canvas => paint(canvas.getContext('2d')),
        drawLayers(main, seed, layers) {
            const off = env.createCanvas(main.width, main.height);
            this.draw(off, seed, layers[0]);
            main.getContext('2d').drawImage(off, 0, 0);
        },
    };
    return renderLayersSVG(engine, 's', [{ id: 'test' }], {}, { width: 100, height: 100 });
}
/** Éléments dessinés dans le calque de drawn(), un par ligne, sans indentation. */
const elements = result =>
    result.svg
        .split('\n')
        .map(l => l.trim())
        .filter(
            l =>
                l &&
                !/^<\/?(svg|g|defs|style)[ >]/.test(l) &&
                !/^<(linearGradient|radialGradient|pattern|filter|mask) /.test(l)
        );

/** Définition d'identifiant `id` dans un SVG (ligne de <defs>). */
const definition = (svg, id) =>
    svg
        .split('\n')
        .find(l => l.includes(` id="${id}"`))
        ?.trim();
/** Identifiant désigné par url(#…) dans une ligne. */
const urlOf = (line, attr) => new RegExp(`${attr}="url\\(#([^)]+)\\)"`).exec(line)?.[1];

// ---------------------------------------------------------------------------
// Images des galeries
// ---------------------------------------------------------------------------

test('même graine, même document → même SVG ; autre graine → autre SVG', () => {
    const gen = load('skyline');
    const a = renderGeneratorSVG(gen, 'graine');
    assert.equal(renderGeneratorSVG(gen, 'graine'), a);
    assert.notEqual(renderGeneratorSVG(gen, 'autre graine'), a);
    assert.ok(a.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(a.includes('width="1200" height="750" viewBox="0 0 1200 750"'), 'taille par défaut');
});

test('58 galeries, textures chargées : SVG bien formé, rien ne manque, un groupe par calque posé', async () => {
    assert.equal(ids.length, 58);
    await VisualSeed.initTextures(); // motifs préparés avec le canvas « du navigateur »
    const [reads, calls] = [documentReads, canvasCalls];
    const engine = VisualSeed.engineFor(2);
    for (const id of ids) {
        const gen = load(id);
        for (const s of [gen.showcase[0], { seed: `${id}-0` }]) {
            const { doc } = resolveGenerator(gen, s.seed, s.axes ?? {});
            const { svg, missing } = renderLayersSVG(
                engine,
                s.seed,
                doc.layers,
                {},
                {
                    width: 600,
                    height: 375,
                }
            );
            assert.equal(xmlError(svg), null, `${id} (${s.seed})`);
            assert.deepEqual(missing, [], `${id} (${s.seed}) : rien ne manque`);
            // Hors des motifs en base64, où ces lettres peuvent se suivre par hasard
            const text = svg.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, '');
            assert.ok(
                !/NaN|Infinity|undefined|null|\[object/.test(text),
                `${id} : valeur invalide`
            );
            const layerIds = gen.layers.map(l => l.id);
            const g = groups(svg).filter(x => x['inkscape:groupmode'] === 'layer');
            assert.ok(g.length >= 1, `${id} : aucun calque`);
            assert.ok(
                g.every(x => layerIds.includes(x.id) && x['inkscape:label'] === x.id),
                `${id} : groupe inconnu`
            );
            // Dans l'ordre des calques du générateur ; un calque « Derrière » (destination-over)
            // passe sous ceux qui le précèdent
            const order = g.map(x => layerIds.indexOf(x.id));
            const behind = new Set(
                doc.layers.filter(l => l.compositeOperation === 'destination-over').map(l => l.id)
            );
            const expected = [];
            for (const i of [...order].sort((p, q) => p - q))
                if (behind.has(layerIds[i])) expected.unshift(i);
                else expected.push(i);
            assert.deepEqual(order, expected, `${id} : ordre`);
        }
    }
    assert.equal(documentReads, reads);
    assert.equal(canvasCalls, calls, 'aucun canvas du navigateur créé');
});

test('Skyline : mêmes calques, opacités et modes de fusion que le rendu canvas', () => {
    const gen = load('skyline');
    for (const s of [...gen.showcase, { seed: 'skyline-0' }, { seed: 'skyline-1' }]) {
        const { doc } = resolveGenerator(gen, s.seed, s.axes ?? {});
        const main = makeCanvas(1200, 750);
        VisualSeed.render(main, s.seed, doc);
        const poses = main.log.filter(e => e.op === 'drawImage');
        const g = groups(VisualSeed.renderSVG(s.seed, doc));
        assert.equal(g.length, poses.length, `${s.seed} : un groupe par calque posé`);
        poses.forEach(({ state }, i) => {
            const opacity = state.globalAlpha === 1 ? undefined : num(state.globalAlpha);
            assert.equal(g[i].opacity, opacity, `${s.seed} / ${g[i].id} : opacité`);
            const blend = state.globalCompositeOperation;
            const style = `isolation:isolate${blend === 'source-over' ? '' : `;mix-blend-mode:${blend}`}`;
            assert.equal(g[i].style, style, `${s.seed} / ${g[i].id} : fusion`);
            assert.equal(g[i]['inkscape:groupmode'], 'layer');
        });
    }
    // Groupes et formes attendus : l'astre (cercle), les rayons et les immeubles (traits)
    const svg = renderGeneratorSVG(gen, gen.showcase[0].seed, gen.showcase[0].axes);
    assert.deepEqual(
        groups(svg).map(x => x.id),
        ['astre', 'rayons', 'immeubles']
    );
    const layer = id =>
        svg.slice(svg.indexOf(`<g id="${id}"`), svg.indexOf('</g>', svg.indexOf(`<g id="${id}"`)));
    assert.equal(count(layer('astre'), 'circle'), 1);
    assert.ok(count(layer('rayons'), 'line') > 5);
    assert.ok(count(layer('immeubles'), 'line') > 5);
});

test('formes : mêmes cercles et mêmes traits que le canvas', () => {
    const doc = {
        density: 12,
        palette: 'nuit',
        shapes: { discs: { usage: 1 }, lines: { usage: 1 } },
        styles: { fill: true, outline: false, opacity: false, shadow: false },
    };
    // Rendu canvas : le calque est dessiné dans un canvas hors écran, qu'on garde
    const layers = [];
    VisualSeed.createCanvas = (w, h) => layers[layers.push(makeCanvas(w, h)) - 1];
    try {
        VisualSeed.render(makeCanvas(600, 375), 'f', doc);
    } finally {
        VisualSeed.createCanvas = browserCanvas;
    }
    const { log } = layers[0];
    const svg = VisualSeed.renderSVG('f', doc, { width: 600, height: 375 });
    // Mêmes nombres, à l'arrondi de 2 décimales près
    const same = (got, expected, what) => {
        assert.equal(got.length, expected.length, what);
        got.forEach((g, i) =>
            g.forEach((v, k) =>
                assert.ok(
                    Math.abs(v - expected[i][k]) <= 0.0051,
                    `${what} ${i} : ${g} / ${expected[i]}`
                )
            )
        );
    };
    const arcs = log.filter(e => e.op === 'arc').map(e => e.args.slice(0, 3).map(Number));
    const circles = [...svg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)].map(m =>
        m.slice(1).map(Number)
    );
    assert.ok(arcs.length > 10);
    same(circles, arcs, 'cercle');
    const moves = log.filter(e => e.op === 'moveTo').map(e => e.args.map(Number));
    const ends = log.filter(e => e.op === 'lineTo').map(e => e.args.map(Number));
    const lines = [
        ...svg.matchAll(/<line x1="([^"]+)" y1="([^"]+)" x2="([^"]+)" y2="([^"]+)"/g),
    ].map(m => m.slice(1).map(Number));
    assert.ok(lines.length > 10);
    same(
        lines,
        moves.map((p, i) => [...p, ...ends[i]]),
        'trait'
    );
});

test('le rendu ne touche ni à document ni au canvas du navigateur, et rétablit env.createCanvas', () => {
    const reads = documentReads;
    const calls = canvasCalls;
    renderGeneratorSVG(load('manifesto'), 'dessau');
    assert.equal(documentReads, reads);
    assert.equal(canvasCalls, calls);
    assert.equal(env.createCanvas, browserCanvas);
    // Même si le dessin échoue
    const broken = {
        layers: [
            {
                id: 'fond',
                get density() {
                    throw new Error('calque cassé');
                },
            },
        ],
    };
    assert.throws(() => VisualSeed.renderSVG('x', broken), /calque cassé/);
    assert.equal(env.createCanvas, browserCanvas);
});

test('options : dimensions, viewBox, titre échappé', () => {
    const gen = load('skyline');
    const svg = renderGeneratorSVG(
        gen,
        'a',
        {},
        { width: 3508, height: 2480, title: 'Skyline <a> & "b"' }
    );
    assert.ok(svg.includes('width="3508" height="2480" viewBox="0 0 3508 2480" role="img"'));
    assert.ok(svg.includes('<title>Skyline &lt;a&gt; &amp; &quot;b&quot;</title>'));
    assert.equal(xmlError(svg), null);
    assert.ok(!renderGeneratorSVG(gen, 'a').includes('role='), 'sans titre, pas de rôle');
    assert.throws(() => VisualSeed.renderSVG('a', {}, { width: 0 }), RangeError);
});

/** Définitions <pattern> d'un SVG : { id → { attrs, image (adresse data:) } }. */
const patterns = svg =>
    Object.fromEntries(
        [
            ...svg.matchAll(/<pattern id="([^"]+)"([^>]*?)\/?>(?:<image ([^>]*)\/><\/pattern>)?/g),
        ].map(([, id, attrs, image]) => [
            id,
            { attrs, image: image && /xlink:href="([^"]+)"/.exec(image)[1] },
        ])
    );

test('textures : motif PNG dans un <pattern>, pixels du moteur de textures ; omises avec textures: false', async () => {
    VisualSeed.createCanvas = (w, h) => makeCanvas(w, h);
    await VisualSeed.initTextures();
    VisualSeed.createCanvas = browserCanvas;
    const tex = env.texEngine;
    const gen = load('manifesto');
    const s = gen.showcase.find(x => x.seed === 'dessau');
    const { doc } = resolveGenerator(gen, s.seed, s.axes);
    const engine = VisualSeed.engineFor(2);
    const { svg, missing } = renderLayersSVG(engine, s.seed, doc.layers, {}, {});
    assert.deepEqual(missing, []);
    assert.equal(xmlError(svg), null);
    assert.ok(svg.includes(' xmlns:xlink="http://www.w3.org/1999/xlink"'));
    // Un seul motif (papier, variante 2), répété sur tout le fond en mode multiply
    const p = Object.entries(patterns(svg));
    assert.equal(p.length, 1);
    const [id, { attrs, image }] = p[0];
    assert.ok(attrs.includes('patternUnits="userSpaceOnUse" width="256" height="256"'));
    assert.deepEqual(decodePNG(dataURIBytes(image)).data, new Uint8Array(tex.pixels('paper_2')));
    assert.match(
        svg,
        new RegExp(
            `<rect x="0" y="0" width="1200" height="750" fill="url\\(#${id}\\)" fill-opacity="[0-9.]+" style="mix-blend-mode:multiply"/>`
        )
    );
    assert.equal(svg.split(`url(#${id})`).length - 1, 1);
    // Sans textures : aucun motif, et rien n'est relevé comme manquant
    const without = renderLayersSVG(engine, s.seed, doc.layers, {}, { textures: false });
    assert.deepEqual(without.missing, []);
    assert.ok(!without.svg.includes('pattern') && !without.svg.includes('xlink'));
    assert.equal(count(without.svg, 'rect'), count(svg, 'rect') - 1, 'un élément de moins');
});

test('textures : un motif tourné avec la forme (motif dérivé), une image inconnue relevée', async () => {
    await VisualSeed.initTextures();
    const tex = env.texEngine;
    const { svg, missing } = drawn(ctx => {
        ctx.translate(50, 40);
        ctx.rotate(Math.PI / 6);
        ctx.beginPath();
        ctx.rect(-20, -10, 40, 20);
        ctx.fillStyle = '#ff0000';
        ctx.fill();
        ctx.globalAlpha = 0.12;
        ctx.globalCompositeOperation = 'overlay';
        ctx.fillStyle = ctx.createPattern(tex.cache.wood_2, 'repeat');
        ctx.fill();
        ctx.fillStyle = ctx.createPattern({ width: 4, height: 4 }, 'repeat');
        ctx.fill();
    });
    assert.deepEqual(missing, ['textures']);
    const p = patterns(svg);
    const [base, derived] = Object.keys(p);
    assert.ok(p[base].image.startsWith('data:image/png;base64,'));
    assert.ok(p[derived].attrs.includes(`xlink:href="#${base}"`));
    assert.match(p[derived].attrs, / patternTransform="matrix\(0\.87 0\.5 -0\.5 0\.87 50 40\)"/);
    const lines = elements({ svg });
    // La forme colorée reste un rectangle tourné ; le motif, peint dans le repère de l'image,
    // est un polygone (un attribut transform tournerait le motif une seconde fois)
    assert.match(lines[0], /^<rect [^>]*transform="rotate\(30 /);
    assert.match(
        lines[1],
        new RegExp(
            `^<polygon points="[^"]+" fill="url\\(#${derived}\\)" fill-opacity="0.12" style="mix-blend-mode:overlay"/>$`
        )
    );
    assert.equal(lines.length, 2);
});

// ---------------------------------------------------------------------------
// Contexte SVG
// ---------------------------------------------------------------------------

test('contexte : fill puis stroke du même tracé → un seul élément ; un rectangle entre deux → deux', () => {
    const one = elements(
        drawn(ctx => {
            ctx.fillStyle = '#ff0000';
            ctx.strokeStyle = '#0000ff';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(10, 10);
            ctx.lineTo(90, 10);
            ctx.lineTo(50, 80);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        })
    );
    assert.deepEqual(one, [
        '<polygon points="10,10 90,10 50,80" fill="#ff0000" stroke="#0000ff" stroke-width="3"/>',
    ]);
    const two = elements(
        drawn(ctx => {
            ctx.beginPath();
            ctx.arc(50, 50, 20, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillRect(0, 0, 10, 10);
            ctx.stroke();
        })
    );
    assert.deepEqual(two, [
        '<circle cx="50" cy="50" r="20" fill="#000000"/>',
        '<rect x="0" y="0" width="10" height="10" fill="#000000"/>',
        '<circle cx="50" cy="50" r="20" fill="none" stroke="#000000" stroke-width="1"/>',
    ]);
});

test('contexte : rectangles droits ou tournés, arcs, lignes, segments nuls ignorés', () => {
    const out = elements(
        drawn(ctx => {
            ctx.save();
            ctx.translate(50, 50);
            ctx.rotate(Math.PI / 6);
            ctx.beginPath();
            ctx.rect(-10, -5, 20, 10);
            ctx.fill();
            ctx.rotate(Math.PI / 3); // 90° en tout : rectangle resté droit, côtés échangés
            ctx.beginPath();
            ctx.rect(-10, -5, 20, 10);
            ctx.fill();
            ctx.restore();
            ctx.beginPath();
            ctx.arc(50, 50, 10, 0, Math.PI / 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.lineTo(1, 2); // sans moveTo : ouvre le sous-tracé
            ctx.lineTo(3, 4);
            ctx.lineTo(5, 4);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(7, 7);
            ctx.lineTo(7, 7); // longueur nulle : rien (le canvas l'ignore aussi)
            ctx.lineCap = 'round';
            ctx.stroke();
        })
    );
    const [x, y] = [
        50 - 10 * Math.cos(Math.PI / 6) + 5 * Math.sin(Math.PI / 6),
        50 - 10 * Math.sin(Math.PI / 6) - 5 * Math.cos(Math.PI / 6),
    ];
    assert.deepEqual(out, [
        `<rect x="${num(x)}" y="${num(y)}" width="20" height="10" transform="rotate(30 ${num(x)} ${num(y)})" fill="#000000"/>`,
        '<rect x="45" y="40" width="10" height="20" fill="#000000"/>',
        '<path d="M60 50 A10 10 0 0 1 50 60" fill="none" stroke="#000000" stroke-width="1"/>',
        '<polyline points="1,2 3,4 5,4" fill="none" stroke="#000000" stroke-width="1"/>',
    ]);
});

test('contexte : couleurs normalisées, opacités, valeurs invalides ignorées', () => {
    const out = elements(
        drawn(ctx => {
            ctx.fillStyle = 'hsl(120, 100%, 50%)';
            ctx.globalAlpha = 0.5;
            ctx.fillRect(0, 0, 10, 10);
            ctx.fillStyle = 'rgba(255, 0, 0, 0.5)';
            ctx.fillRect(0, 0, 10, 10);
            ctx.globalAlpha = 2; // ignoré, comme le canvas
            ctx.fillStyle = 'pas une couleur'; // ignoré
            ctx.lineWidth = -1; // ignoré
            ctx.fillRect(0, 0, 10, 10);
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(0, 0, 0, 0)'; // transparent : rien à peindre
            ctx.fillRect(0, 0, 10, 10);
        })
    );
    assert.deepEqual(out, [
        '<rect x="0" y="0" width="10" height="10" fill="#00ff00" fill-opacity="0.5"/>',
        '<rect x="0" y="0" width="10" height="10" fill="#ff0000" fill-opacity="0.25"/>',
        '<rect x="0" y="0" width="10" height="10" fill="#ff0000" fill-opacity="0.25"/>',
    ]);
    assert.deepEqual(svgColor('#7C6CFF80'), { value: '#7c6cff', alpha: 128 / 255 });
    assert.equal(svgColor("n'importe quoi"), null);
});

test('contexte : pointillés, extrémités, épaisseur ; cercle en tirets tourné comme le canvas', () => {
    const out = elements(
        drawn(ctx => {
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 2, 1]); // longueur impaire : répétée, comme le canvas
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(100, 0);
            ctx.stroke();
            ctx.setLineDash([3, 3]);
            ctx.translate(50, 50);
            ctx.rotate(Math.PI / 2);
            ctx.beginPath();
            ctx.arc(0, 0, 10, 0, Math.PI * 2);
            ctx.stroke();
        })
    );
    assert.deepEqual(out, [
        '<line x1="0" y1="0" x2="100" y2="0" fill="none" stroke="#000000" stroke-width="2" stroke-dasharray="4 2 1 4 2 1" stroke-linecap="round"/>',
        '<circle cx="50" cy="50" r="10" transform="rotate(90 50 50)" fill="none" stroke="#000000" stroke-width="2" stroke-dasharray="3 3" stroke-linecap="round"/>',
    ]);
});

test('contexte : dégradés dans <defs>, arrêts triés, identifiants préfixés par le contenu', () => {
    const paint =
        (color = '#ff0000') =>
        ctx => {
            const g = ctx.createLinearGradient(0, 0, 0, 100);
            g.addColorStop(1, color);
            g.addColorStop(0, 'rgba(0, 0, 255, 0.5)');
            assert.throws(() => g.addColorStop(0.5, 'rouge vif'), { name: 'SyntaxError' });
            assert.throws(() => g.addColorStop(2, '#000'), { name: 'IndexSizeError' });
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 100, 50);
            ctx.fillRect(0, 50, 100, 50); // même dégradé : une seule définition
            const r = ctx.createRadialGradient(20, 30, 0, 20, 30, 40);
            r.addColorStop(0, '#ffffff');
            ctx.fillStyle = r;
            ctx.fillRect(0, 0, 100, 100);
        };
    const { svg } = drawn(paint());
    const [, prefix] = svg.match(/<linearGradient id="(vs[0-9a-z]+-)1"/);
    assert.ok(
        svg.includes(
            `<linearGradient id="${prefix}1" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100"><stop offset="0" stop-color="#0000ff" stop-opacity="0.5"/><stop offset="1" stop-color="#ff0000"/></linearGradient>`
        ),
        svg
    );
    assert.ok(
        svg.includes(
            `<radialGradient id="${prefix}2" gradientUnits="userSpaceOnUse" cx="20" cy="30" r="40">`
        )
    );
    assert.equal(svg.split(`fill="url(#${prefix}1)"`).length - 1, 2);
    assert.equal(xmlError(svg), null);
    // Une autre image a un autre préfixe ; la même image, le même
    assert.equal(drawn(paint()).svg, svg);
    assert.ok(!drawn(paint('#00ff00')).svg.includes(prefix));
});

test('contexte : noms de groupes valides et uniques, effacement, texte, échelle non uniforme refusée', () => {
    const engine = {
        draw(canvas, seed, layer) {
            const ctx = canvas.getContext('2d');
            ctx.fillRect(0, 0, 10, 10);
            ctx.clearRect(0, 0, canvas.width, canvas.height); // tout effacé
            ctx.fillStyle = '#ffffff';
            ctx.fillText(`calque ${layer.id ?? '?'}`, 5, 5);
        },
        drawLayers(main, seed, layers) {
            for (const layer of layers) {
                const off = env.createCanvas(main.width, main.height);
                this.draw(off, seed, layer);
                main.getContext('2d').drawImage(off, 0, 0);
            }
        },
    };
    const { svg } = renderLayersSVG(
        engine,
        's',
        [{ id: 'a b' }, { id: '2' }, { id: 'a b' }, {}],
        {},
        { width: 20, height: 20 }
    );
    assert.deepEqual(
        groups(svg).map(g => [g.id, g['inkscape:label']]),
        [
            ['a-b', 'a b'],
            ['_2', '2'],
            ['a-b-2', 'a b'],
            ['layer-4', 'layer-4'],
        ]
    );
    assert.equal(count(svg, 'rect'), 0, 'effacé');
    assert.ok(
        svg.includes(
            '<text x="5" y="5" fill="#ffffff" style="font:10px sans-serif">calque a b</text>'
        )
    );
    assert.equal(xmlError(svg), null);
    const c = new SvgCanvas(10, 10).getContext('2d');
    c.scale(2, 1);
    assert.throws(() => c.arc(0, 0, 1, 0, 1), /non uniforme/);
});

test('composition : modes de fusion des calques ; lighter → screen puis plus-lighter ; masque et ombres écrits', () => {
    const layers = [
        { id: 'fond', density: 2 },
        { id: 'multi', density: 2, compositeOperation: 'multiply', layerOpacity: 0.4 },
        { id: 'plus', density: 2, compositeOperation: 'lighter' },
        { id: 'plis', density: 2, compositeOperation: 'source-atop' },
        { id: 'ombre', density: 2, styles: { shadow: true }, shadowBlur: 4 },
    ];
    const { svg, missing } = renderLayersSVG(VisualSeed.engineFor(2), 's', layers, {}, {});
    assert.deepEqual(missing, []);
    assert.equal(xmlError(svg), null);
    const g = Object.fromEntries(groups(svg).map(x => [x.id, x]));
    assert.equal(g.fond.style, 'isolation:isolate');
    assert.equal(g.multi.style, 'isolation:isolate;mix-blend-mode:multiply');
    assert.equal(g.multi.opacity, '0.4');
    // Additif : classe vs-lighter, screen là où plus-lighter n'est pas lu (Inkscape, VectorCraft)
    assert.equal(g.plus.style, 'isolation:isolate');
    assert.equal(g.plus.class, 'vs-lighter');
    assert.ok(
        svg.includes(
            '<style>.vs-lighter{mix-blend-mode:screen}@supports (mix-blend-mode:plus-lighter){.vs-lighter{mix-blend-mode:plus-lighter}}</style>'
        )
    );
    assert.match(
        definition(svg, urlOf(`mask="${g.plis.mask}"`, 'mask')),
        /^<mask id="[^"]+" maskUnits="userSpaceOnUse" x="0" y="0" width="1200" height="750"><g>.*fill="#ffffff"/
    );
    const shadowed = svg.split('\n').filter(l => l.includes(' filter="url(#'));
    assert.ok(shadowed.length > 0, 'formes ombrées');
    // Sans mode additif ni texture : ni <style> ni espace de noms xlink
    const plain = renderLayersSVG(VisualSeed.engineFor(2), 's', [layers[0]], {}, {}).svg;
    assert.ok(!plain.includes('<style') && !plain.includes('xlink'));
});

test('ombres : filtre SVG 1.1 (flou de l’alpha, décalage, couleur) puis la forme ; décalage dans le repère de l’image', () => {
    const { svg, missing } = drawn(ctx => {
        ctx.shadowColor = 'rgba(20, 14, 8, 0.85)';
        ctx.shadowBlur = 15;
        ctx.shadowOffsetX = 5;
        ctx.shadowOffsetY = 5;
        ctx.fillStyle = '#e8b04a';
        ctx.beginPath();
        ctx.arc(30, 30, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke(); // le canvas ombre le contour à part : deux éléments
        ctx.translate(60, 60);
        ctx.rotate(Math.PI / 6);
        ctx.fillRect(-10, -5, 20, 10); // tourné : un polygone, sans attribut transform
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.shadowBlur = 0; // décalage seul : pas de flou
        ctx.fillRect(0, 0, 5, 5);
        ctx.shadowColor = 'rgba(0, 0, 0, 0)'; // ombre transparente : aucune
        ctx.fillRect(10, 0, 5, 5);
    });
    assert.deepEqual(missing, []);
    assert.equal(xmlError(svg), null);
    const lines = elements({ svg });
    assert.equal(lines.length, 5);
    const blurred = urlOf(lines[0], 'filter');
    assert.match(lines[0], /^<circle cx="30" cy="30" r="10" fill="#e8b04a" filter=/);
    assert.match(
        lines[1],
        /^<circle cx="30" cy="30" r="10" fill="none" stroke="#000000" stroke-width="1" filter=/
    );
    assert.match(lines[2], /^<polygon points="[^"]+" fill="#e8b04a" filter=/);
    assert.equal(urlOf(lines[1], 'filter'), blurred, 'mêmes réglages, même filtre');
    assert.equal(urlOf(lines[2], 'filter'), blurred);
    assert.equal(
        definition(svg, blurred),
        `<filter id="${blurred}" filterUnits="userSpaceOnUse" x="0" y="0" width="100" height="100" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceAlpha" stdDeviation="7.5"/><feOffset dx="5" dy="5" result="ombre"/><feFlood flood-color="#140e08" flood-opacity="0.85"/><feComposite in2="ombre" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
    );
    const offsetOnly = definition(svg, urlOf(lines[3], 'filter'));
    assert.ok(!offsetOnly.includes('feGaussianBlur'));
    assert.ok(offsetOnly.includes('<feOffset in="SourceAlpha" dx="5" dy="5" result="ombre"/>'));
    assert.equal(lines[4], '<rect x="10" y="0" width="5" height="5" fill="#e8b04a"/>');
});

/** Moteur minimal : chaque calque est dessiné par sa fonction paint, posé avec op et alpha. */
const stubEngine = {
    draw: (canvas, seed, layer) => layer.paint(canvas.getContext('2d')),
    drawLayers(main, seed, layers) {
        const ctx = main.getContext('2d');
        for (const layer of layers) {
            const off = env.createCanvas(main.width, main.height);
            this.draw(off, seed, layer);
            ctx.save();
            ctx.globalAlpha = layer.alpha ?? 1;
            ctx.globalCompositeOperation = layer.op ?? 'source-over';
            ctx.drawImage(off, 0, 0);
            ctx.restore();
        }
    },
};
const line = (x1, y1, x2, y2) => ctx => {
    ctx.strokeStyle = '#1a1208';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
};

test('masque d’écrêtage (source-atop) : copie blanche de ce qui est dessous ; Derrière (destination-over) : placé avant', () => {
    const sheets = ctx => {
        ctx.shadowColor = 'rgba(20, 14, 8, 0.85)';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#e8b04a';
        ctx.beginPath();
        ctx.moveTo(10, 10);
        ctx.lineTo(60, 10);
        ctx.lineTo(60, 60);
        ctx.closePath();
        ctx.fill();
        ctx.shadowColor = 'rgba(0, 0, 0, 0)';
        const g = ctx.createLinearGradient(0, 0, 0, 100);
        g.addColorStop(0, 'rgba(255, 0, 0, 0.5)');
        g.addColorStop(1, '#0000ff');
        ctx.fillStyle = g;
        ctx.fillRect(70, 70, 20, 20);
    };
    const paper = ctx => {
        ctx.fillStyle = '#efe6d6';
        ctx.fillRect(0, 0, 100, 100);
    };
    const layers = [
        { id: 'plis-seuls', op: 'source-atop', paint: line(0, 0, 100, 100) }, // rien dessous
        { id: 'feuilles', paint: sheets },
        { id: 'plis', op: 'source-atop', alpha: 0.35, paint: line(0, 100, 100, 0) },
        { id: 'papier', op: 'destination-over', paint: paper },
        { id: 'vs1abc-2', paint: line(0, 50, 100, 50) }, // nom en forme d'identifiant de définition
    ];
    const { svg, missing } = renderLayersSVG(
        stubEngine,
        's',
        layers,
        {},
        { width: 100, height: 100 }
    );
    assert.deepEqual(missing, []);
    assert.equal(xmlError(svg), null);
    const g = groups(svg).filter(x => x['inkscape:groupmode'] === 'layer');
    assert.deepEqual(
        g.map(x => x.id),
        ['papier', 'feuilles', 'plis', '_vs1abc-2']
    );
    const plis = g.find(x => x.id === 'plis');
    assert.equal(plis.opacity, '0.35');
    const mask = definition(svg, urlOf(`mask="${plis.mask}"`, 'mask'));
    // Copie blanche des feuilles : ombre blanche, dégradé blanc aux mêmes opacités
    const [, polygon, rect] = /<g>(<polygon [^>]*\/>)(<rect [^>]*\/>)<\/g><\/mask>$/.exec(mask);
    assert.match(
        polygon,
        /^<polygon points="10,10 60,10 60,60" fill="#ffffff" filter="url\(#[^)]+\)"\/>$/
    );
    assert.match(
        definition(svg, urlOf(polygon, 'filter')),
        /flood-color="#ffffff" flood-opacity="0.85"/
    );
    const white = definition(svg, urlOf(rect, 'fill'));
    assert.match(
        white,
        /<stop offset="0" stop-color="#ffffff" stop-opacity="0.5"\/><stop offset="1" stop-color="#ffffff"\/>/
    );
    // Aucun mode de fusion sous le papier : pas de groupe d'isolement en plus
    assert.equal(groups(svg).length, 4);

    // Un mode de fusion déjà posé ne doit pas voir le calque placé derrière : groupe isolé
    const blended = renderLayersSVG(
        stubEngine,
        's',
        [
            { id: 'a', paint: paper },
            { id: 'b', op: 'multiply', paint: sheets },
            { id: 'c', op: 'destination-over', paint: paper },
        ],
        {},
        { width: 100, height: 100 }
    ).svg;
    assert.match(
        blended,
        /<g id="c"[^>]*>[\s\S]*?<\/g>\n {2}<g style="isolation:isolate">\n {4}<g id="a"[\s\S]*<g id="b"[^>]*mix-blend-mode:multiply/
    );
    assert.equal(xmlError(blended), null);
});
