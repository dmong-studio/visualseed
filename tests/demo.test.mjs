// Page de démonstration (js/demo.js) : contenu des sections et extraits de code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pickGenerator, pickAxes } from '../js/generator.js';
import * as D from '../js/demo.js';

const root = new URL('../', import.meta.url);
const ids = JSON.parse(await readFile(new URL('generators/index.json', root), 'utf8'));
const gens = await Promise.all(
    ids.map(async id => JSON.parse(await readFile(new URL(`generators/${id}.json`, root), 'utf8')))
);
const byId = Object.fromEntries(gens.map(g => [g.id, g]));

// Un extrait se lit comme le corps d'une fonction asynchrone, sans ses lignes d'import
const AsyncFunction = (async () => {}).constructor;
const parses = code =>
    new AsyncFunction(
        code
            .split('\n')
            .filter(l => !l.startsWith('import '))
            .join('\n')
    );

test('pochettes : huit titres, huit galeries différentes', () => {
    assert.equal(D.COVER_TITLES.length, 8);
    const picked = D.COVER_TITLES.map(title => pickGenerator(gens, title).id);
    assert.equal(new Set(picked).size, 8, picked.join(', '));
    // Choix de l'auteur du 19 novembre : ordre de la grille et galeries tirées. Une galerie
    // ajoutée ou retirée peut changer ce tirage : refaire alors l'image d'accueil du README
    // (docs/images/covers.webp) et revoir les titres.
    assert.deepEqual(picked, [
        'kaleidoscope',
        'cellules',
        'ceramique',
        'lanternes',
        'vortex',
        'prisme',
        'topographie',
        'trame-eclipse',
    ]);
});

test('blog : chaque galerie citée existe, les six articles suivent la table des cas d’usage', () => {
    for (const id of [...Object.values(D.TOPICS), ...D.CALM]) assert.ok(byId[id], id);
    assert.deepEqual(
        D.BLOG_POSTS.map(p => D.blogGenerator(gens, p.address, p.topic).id),
        ['foret-fractale', 'reseau', 'topographie', 'ondes', 'origami', 'circuit']
    );
});

test('blog : sans sujet connu, le générateur vient de la sélection calme, tiré par l’adresse', () => {
    for (const address of ['/blog/a', '/blog/b', '/notes/2026', '']) {
        for (const topic of [null, '', 'inconnu']) {
            const gen = D.blogGenerator(gens, address, topic);
            assert.ok(D.CALM.includes(gen.id), `${address} ${topic} → ${gen.id}`);
            assert.equal(gen, D.blogGenerator(gens, address, topic));
        }
    }
    assert.equal(D.blogGenerator([], '/blog/a', 'recursion'), null);
});

test('série : axes imposés et palettes de départ valides', () => {
    for (const [id, { overrides, palette }] of Object.entries(D.SERIES)) {
        const gen = byId[id];
        assert.ok(gen, id);
        assert.ok(palette in gen.axes.palette.values, `${id} : ${palette}`);
        for (const [axis, value] of Object.entries(overrides))
            assert.ok(value in gen.axes[axis].values, `${id} : ${axis}=${value}`);
    }
    assert.equal(D.episodeSeed(3), 'episode-3');
});

test('comment ça marche : palettes de Skyline, la seconde bande garde les axes', () => {
    const gen = byId[D.HOW_GENERATOR];
    for (const p of [...D.HOW_PALETTES, D.HOW_SEEDS_PALETTE])
        assert.ok(p in gen.axes.palette.values, p);
    const axes = pickAxes(gen, D.HOW_SEED, { palette: D.HOW_SEEDS_PALETTE });
    for (const seed of D.HOW_SEEDS) assert.deepEqual(pickAxes(gen, seed, axes), axes);
});

test('image du jour : date UTC au format AAAA-MM-JJ', () => {
    assert.equal(D.daySeed(new Date('2026-11-19T23:30:00Z')), '2026-11-19');
    assert.equal(D.daySeed(new Date('2026-11-20T00:30:00+02:00')), '2026-11-19');
    assert.ok(D.isDaySeed('2026-02-28'));
    for (const bad of ['2026-02-30', '2026-13-01', '19/11/2026', '', 'abc'])
        assert.equal(D.isDaySeed(bad), false, bad);
});

test('extraits : chemins vers visualseed/, valeurs en cours, syntaxe valide', () => {
    const snippets = [
        D.coversSnippet(),
        D.coversSnippet('Night Drive'),
        D.blogSnippet('/blog/inside-the-event-loop', 'async'),
        D.blogSnippet('/x', null),
        D.seriesSnippet('manifesto', 'jaune'),
        D.daySnippet(),
        D.howSnippet(),
    ];
    for (const code of snippets) {
        assert.ok(code.includes('./visualseed/'), code);
        assert.doesNotThrow(() => parses(code), code);
    }
    assert.match(D.coversSnippet('Night Drive'), /const title = 'Night Drive';/);
    assert.match(D.blogSnippet('/x', null), /const topic = null;/);
    assert.match(D.blogSnippet('/x', 'async'), /const topic = 'async';/);
    assert.match(
        D.seriesSnippet('manifesto', 'jaune'),
        /\{ palette: 'jaune', composition: 'grille' \}/
    );
    assert.match(D.seriesSnippet(), /generators\/skyline\.json/);
});

test('extraits : un titre piégé reste une chaîne', () => {
    const code = D.coversSnippet("it's </script><b>");
    assert.ok(!code.includes('</script>'), code);
    assert.doesNotThrow(() => parses(code));
});

test('extraits : U+2028 et U+2029 dans l’adresse du blog ne coupent pas le commentaire (F3)', () => {
    const lines = D.blogSnippet('/x', null).split('\n').length;
    for (const address of ["/x\u2028alert('a')//", "/x\u2029alert('a')//", '/x\u2028</script>']) {
        const code = D.blogSnippet(address, null);
        assert.ok(!/[\u2028\u2029]/.test(code), 'séparateur de ligne brut');
        assert.ok(!code.includes('</script>'), code);
        assert.equal(code.split(/\r\n|[\n\r\u2028\u2029]/).length, lines, code);
        assert.doesNotThrow(() => parses(code), code);
    }
    for (const title of ['a\u2028b', 'a\u2029b']) {
        const code = D.coversSnippet(title);
        assert.ok(!/[\u2028\u2029]/.test(code));
        assert.doesNotThrow(() => parses(code));
    }
});
