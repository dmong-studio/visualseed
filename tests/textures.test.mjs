// Textures hors navigateur : avec un createCanvas fourni (ici le faux canvas), initTextures
// prépare les 30 motifs sans toucher à `document`, et les galeries à texture se dessinent.
// pixels(key) recalcule les octets d'un motif sans canvas (rendu SVG).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VisualSeed } from '../js/VisualSeed.js';
import { TextureEngine } from '../js/TextureEngine.js';
import { env } from '../js/engine/env.js';
import { resolveGenerator, usesTextures } from '../js/generator.js';
import { makeCanvas } from './mock-canvas.mjs';

const root = new URL('../', import.meta.url);
const load = id => JSON.parse(readFileSync(new URL(`generators/${id}.json`, root), 'utf8'));
const ids = JSON.parse(readFileSync(new URL('generators/index.json', root), 'utf8'));

VisualSeed.createCanvas = (w, h) => makeCanvas(w, h);

// Toute lecture de `document` est comptée (il n'existe pas sous Node)
let documentReads = 0;
Object.defineProperty(globalThis, 'document', {
    configurable: true,
    get() {
        documentReads++;
        return undefined;
    },
});

test('initTextures avec un createCanvas fourni : 30 motifs, sans toucher à document', async () => {
    assert.equal(typeof createImageBitmap, 'undefined', 'Node ne fournit pas createImageBitmap');
    await VisualSeed.initTextures();
    assert.equal(documentReads, 0);
    const cache = env.texEngine.cache;
    assert.equal(Object.keys(cache).length, 30);
    for (const [key, canvas] of Object.entries(cache)) {
        assert.ok(canvas.__mockCanvas, `${key} : le motif est le canvas fourni`);
        assert.deepEqual([canvas.width, canvas.height], [256, 256]);
        assert.ok(
            canvas.log.some(e => e.op === 'putImageData' && e.args[0].startsWith('imagedata:')),
            `${key} : pixels posés`
        );
    }
});

test('les motifs sont déterministes et tous différents', async () => {
    await VisualSeed.initTextures();
    const pixels = engine =>
        Object.fromEntries(
            Object.entries(engine.cache).map(([k, c]) => [
                k,
                c.log.find(e => e.op === 'putImageData').args[0],
            ])
        );
    const again = new TextureEngine(256, 256);
    await again.pregenerate();
    const a = pixels(env.texEngine);
    assert.deepEqual(pixels(again), a);
    assert.equal(new Set(Object.values(a)).size, 30);
});

test('pixels(key) : les octets posés dans le canvas du motif, sans canvas ; keyOf retrouve la clé', async () => {
    await VisualSeed.initTextures();
    const tex = env.texEngine;
    assert.deepEqual(Object.keys(tex.cache), TextureEngine.KEYS, 'ordre de préparation');
    const sha1 = data => createHash('sha1').update(data).digest('hex').slice(0, 12);
    const reads = documentReads;
    for (const key of TextureEngine.KEYS) {
        const posed = tex.cache[key].log.find(e => e.op === 'putImageData').args[0];
        const pixels = tex.pixels(key);
        assert.equal(pixels.length, 256 * 256 * 4);
        assert.equal(`imagedata:${sha1(pixels)}`, posed, key);
        assert.equal(tex.keyOf(tex.cache[key]), key);
    }
    assert.equal(documentReads, reads);
    assert.equal(tex.keyOf({}), null);
    assert.throws(() => tex.pixels('papier_9'), RangeError);
});

test('usesTextures : calque, table, variante, axe continu', () => {
    const base = { layers: [{ id: 'fond' }] };
    const paper = { type: 'paper' };
    assert.equal(usesTextures(base), false);
    assert.equal(usesTextures({ layers: [{ id: 'fond', bgTexture: paper }] }), true);
    assert.equal(usesTextures({ ...base, defs: { tons: { a: { texture: paper } } } }), true);
    const patched = value => ({
        ...base,
        axes: { grain: { values: ['oui'], patches: { oui: { fond: { bgTexture: value } } } } },
    });
    assert.equal(usesTextures(patched(paper)), true);
    assert.equal(usesTextures(patched(null)), false, 'une variante qui retire la texture');
    const target = path => ({
        ...base,
        axes: { a: { range: { min: 0, max: 1 }, targets: [{ layer: 'fond', path }] } },
    });
    assert.equal(usesTextures(target('bgTexture.opacity')), true);
    assert.equal(usesTextures(target('layerOpacity')), false);
    // Un axe nommé « texture » n'est pas l'option texture
    assert.equal(
        usesTextures({ ...base, axes: { texture: { label: 'T', values: ['a'] } } }),
        false
    );
});

test('les 14 galeries à texture se dessinent sous Node avec leurs motifs', async () => {
    await VisualSeed.initTextures();
    const textured = ids.filter(id => usesTextures(load(id)));
    assert.equal(textured.length, 14, textured.join(', '));
    const offscreen = [];
    VisualSeed.createCanvas = (w, h) => {
        const c = makeCanvas(w, h);
        offscreen.push(c);
        return c;
    };
    try {
        for (const id of textured) {
            const gen = load(id);
            // Sur toute la vitrine, au moins une image pose un motif (dans le canvas d'un calque)
            offscreen.length = 0;
            for (const s of gen.showcase)
                VisualSeed.render(makeCanvas(), s.seed, resolveGenerator(gen, s.seed, s.axes).doc);
            assert.ok(
                offscreen.some(c => c.log.some(e => e.op === 'createPattern')),
                `${id} : aucun motif posé`
            );
        }
    } finally {
        VisualSeed.createCanvas = (w, h) => makeCanvas(w, h);
    }
    assert.equal(documentReads, 0);
});
