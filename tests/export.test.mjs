// Export au format choisi (agrandissement des galeries) : formats, taille d'aperçu, dimensions
// saisies, nom du fichier. L'export lui-même est vérifié par tests/browser/gallery.test.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    EXPORT_FORMATS,
    MAX_EXPORT_SIZE,
    previewSize,
    parseSize,
    seedSlug,
    exportFileName,
    jsonFileName,
} from '../js/generator-view.js';
import fr from '../js/locales/fr.js';
import en from '../js/locales/en.js';

test('formats : les sept formats décidés, 16:10 en premier, un nom dans chaque langue', () => {
    assert.deepEqual(
        EXPORT_FORMATS.map(f => `${f.id} ${f.width}x${f.height}`),
        [
            'cover 1200x750',
            'share 1200x630',
            'square 3000x3000',
            'desktop 3840x2160',
            'phone 1170x2532',
            'a4-landscape 3508x2480',
            'a4-portrait 2480x3508',
        ]
    );
    for (const f of [...EXPORT_FORMATS, { id: 'custom' }])
        for (const locale of [fr, en]) assert.ok(locale.zoom.formats[f.id], f.id);
    // Le nom affiché donne la taille exacte du format
    for (const f of EXPORT_FORMATS)
        assert.ok(fr.zoom.formats[f.id].endsWith(`${f.width} × ${f.height}`), f.id);
    assert.equal(MAX_EXPORT_SIZE, 8000);
});

test('aperçu : mêmes proportions, côté le plus long à 1200 au plus', () => {
    assert.deepEqual(previewSize(1200, 750), [1200, 750]);
    assert.deepEqual(previewSize(1200, 630), [1200, 630]);
    assert.deepEqual(previewSize(3000, 3000), [1200, 1200]);
    assert.deepEqual(previewSize(3840, 2160), [1200, 675]);
    assert.deepEqual(previewSize(1170, 2532), [555, 1200]);
    assert.deepEqual(previewSize(640, 400), [640, 400], 'pas agrandi');
    assert.deepEqual(previewSize(8000, 1), [1200, 1], 'jamais moins d’un pixel');
});

test('dimensions saisies : entier de 1 à 8000, sinon null', () => {
    for (const [value, expected] of [
        ['640', 640],
        [' 400 ', 400],
        ['8000', 8000],
        ['1', 1],
        ['0', null],
        ['8001', null],
        ['12.5', null],
        ['-3', null],
        ['', null],
        ['abc', null],
        [undefined, null],
    ])
        assert.equal(parseSize(value), expected, JSON.stringify(value));
});

test('nom du fichier : galerie, graine nettoyée, taille, type', () => {
    const gen = { id: 'skyline' };
    assert.equal(seedSlug('/blog/understanding-recursion'), 'blog-understanding-recursion');
    assert.equal(seedSlug('/blog/x'), 'blog-x');
    assert.equal(seedSlug('Épisode 12 : été'), 'Épisode-12-été');
    assert.equal(seedSlug('../../etc/passwd'), 'etc-passwd');
    assert.equal(seedSlug('a<b>c?d*e|f"g'), 'a-b-c-d-e-f-g');
    assert.equal(seedSlug('x'.repeat(200)).length, 80);
    assert.equal(
        exportFileName(gen, '/blog/understanding-recursion', 1200, 630, 'png'),
        'skyline-blog-understanding-recursion-1200x630.png'
    );
    assert.equal(
        exportFileName(gen, 'episode-1', 3000, 3000, 'svg'),
        'skyline-episode-1-3000x3000.svg'
    );
    assert.equal(exportFileName(gen, '', 1200, 750), 'skyline-1200x750.png', 'graine vide');
    assert.equal(exportFileName({}, 'a', 10, 10), 'visualseed-a-10x10.png', 'brouillon sans id');
});

test('nom du fichier : identifiant d’un brouillon nettoyé comme la graine', () => {
    assert.equal(exportFileName({ id: '../../x' }, 'a', 10, 10), 'x-a-10x10.png');
    assert.equal(exportFileName({ id: 'a/b\\c:d' }, '', 10, 10), 'a-b-c-d-10x10.png');
    assert.equal(exportFileName({ id: '..' }, 'a', 10, 10), 'visualseed-a-10x10.png');
    assert.equal(jsonFileName({ id: '../../x' }), 'x.json');
    assert.equal(jsonFileName({ id: 'C:\\Windows\\x' }), 'C-Windows-x.json');
    assert.equal(jsonFileName({ id: '' }), 'generateur.json');
    // Les identifiants valides ne changent pas
    for (const id of ['skyline', 'foret-fractale', 'mon-generateur', 'a1-b2']) {
        assert.equal(jsonFileName({ id }), `${id}.json`);
        assert.equal(exportFileName({ id }, 's', 1, 1), `${id}-s-1x1.png`);
    }
});
