// Encodeur PNG (js/engine/png.js) : fichiers lus par zlib de Node, pixels identiques, CRC justes,
// déterministe ; compression correcte sur des cas limites ; poids des motifs de texture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { encodePNG, pngDataURI, base64, zlibCompress, crc32 } from '../js/engine/png.js';
import { TextureEngine } from '../js/TextureEngine.js';
import { decodePNG, dataURIBytes } from './png-decode.mjs';

// Suite pseudo-aléatoire reproductible (xorshift)
function noise(length, seed = 1) {
    let s = seed;
    return Uint8Array.from({ length }, () => {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        return s & 0xff;
    });
}

test('zlibCompress : données retrouvées par zlib, cas limites', () => {
    const cases = {
        vide: new Uint8Array(0),
        'un octet': new Uint8Array([42]),
        'texte répété': new TextEncoder().encode('abcabcabc'.repeat(500)),
        'aplat de 100 000 octets': new Uint8Array(100000).fill(7),
        bruit: noise(70000),
        // Répétition à plus de 32 Ko de distance (hors fenêtre) et plus de 2^15 jetons
        'bruit répété au-delà de la fenêtre': (() => {
            const a = noise(40000, 3);
            const out = new Uint8Array(80000);
            out.set(a);
            out.set(a, 40000);
            return out;
        })(),
        'motifs courts': Uint8Array.from({ length: 50000 }, (_, i) => (i % 7) * (i % 13)),
    };
    for (const [name, data] of Object.entries(cases)) {
        const z = zlibCompress(data);
        assert.deepEqual(new Uint8Array(inflateSync(z)), data, name);
    }
    assert.ok(zlibCompress(cases['aplat de 100 000 octets']).length < 1000, 'aplat compressé');
    assert.ok(zlibCompress(cases.bruit).length < 70000 * 1.01, 'bruit : pas plus de 1 % en plus');
});

test('encodePNG : pixels identiques après lecture, CRC justes, déterministe', () => {
    for (const [w, h] of [
        [1, 1],
        [3, 2],
        [17, 9],
        [64, 64],
    ]) {
        const rgba = noise(w * h * 4, w * 7 + h);
        const png = encodePNG(rgba, w, h);
        const back = decodePNG(png);
        assert.deepEqual([back.width, back.height], [w, h]);
        assert.deepEqual(back.data, rgba, `${w}×${h}`);
        assert.deepEqual(back.chunks, ['IHDR', 'IDAT', 'IEND']);
        assert.deepEqual(encodePNG(rgba, w, h), png, 'mêmes pixels, mêmes octets');
    }
    // Dégradé : les filtres de ligne (Sub, Up, Paeth…) le compressent bien
    const ramp = Uint8Array.from({ length: 128 * 128 * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : (((i >> 2) % 128) + ((i >> 9) % 128)) & 0xff
    );
    assert.deepEqual(decodePNG(encodePNG(ramp, 128, 128)).data, ramp);
    assert.ok(encodePNG(ramp, 128, 128).length < 2000, 'dégradé compressé');
    assert.throws(() => encodePNG(new Uint8Array(10), 2, 2), RangeError);
});

test('crc32 et base64 : valeurs de référence', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
    for (const n of [0, 1, 2, 3, 4, 5, 100]) {
        const bytes = noise(n, n + 1);
        assert.equal(base64(bytes), Buffer.from(bytes).toString('base64'), `${n} octets`);
    }
    assert.match(
        pngDataURI(new Uint8Array([255, 0, 0, 255]), 1, 1),
        /^data:image\/png;base64,iVBOR/
    );
});

test('motifs de texture : PNG fidèles, 81 Ko en moyenne dans le fichier, papier sous 105 Ko', () => {
    const tex = new TextureEngine(256, 256);
    let total = 0;
    for (const key of ['paper_0', 'wood_2', 'marble_1', 'metal_0', 'organic_3', 'liquid_1']) {
        const pixels = tex.pixels(key);
        const uri = pngDataURI(pixels, 256, 256);
        assert.deepEqual(decodePNG(dataURIBytes(uri)).data, new Uint8Array(pixels), key);
        total += uri.length;
        if (key === 'paper_0') assert.ok(uri.length < 105 * 1024, `papier : ${uri.length} octets`);
    }
    assert.ok(total / 6 < 90 * 1024, `moyenne : ${Math.round(total / 6 / 1024)} Ko`);
});
