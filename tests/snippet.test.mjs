// « Copier le code » de l'agrandissement : texte de l'extrait qui reproduit une image.
// L'extrait exécuté dans une page est vérifié par tests/browser/gallery.test.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { imageSnippet, jsString, jsValue, CDN_BASE } from '../js/generator-view.js';
import { usesTextures } from '../js/generator.js';

const root = new URL('../', import.meta.url);
const load = id => JSON.parse(readFileSync(new URL(`generators/${id}.json`, root), 'utf8'));
const withoutComments = code => code.replace(/\s*\/\/.*$/gm, '');

test('extrait : image de vitrine à textures, axes imposés (Manifesto « dessau »)', () => {
    const gen = load('manifesto');
    const s = gen.showcase.find(x => x.seed === 'dessau');
    assert.equal(
        imageSnippet(gen, s.seed, s.axes, { locale: 'fr' }),
        `<canvas id="visualseed" width="1200" height="750"></canvas>
<script type="module">
  // Chemins vers une copie de VisualSeed (dossier visualseed/ à côté de la page).
  // Sans copie : remplacer ./visualseed/ par ${CDN_BASE}
  import { VisualSeed } from './visualseed/js/VisualSeed.js';
  import { resolveGenerator } from './visualseed/js/generator.js';

  await VisualSeed.initTextures(); // ce générateur a des textures
  const gen = await (await fetch('./visualseed/generators/manifesto.json')).json();
  const seed = 'dessau';
  const { doc } = resolveGenerator(gen, seed, { palette: 'jaune', inclinaison: 45, traits: 'epais' });
  VisualSeed.render(document.getElementById('visualseed'), seed, doc);
</script>
`
    );
    // En anglais : mêmes lignes de code, commentaires traduits
    const en = imageSnippet(gen, s.seed, s.axes, { locale: 'en' });
    assert.match(en, /\/\/ Paths to a copy of VisualSeed/);
    assert.match(en, /\/\/ this generator has textures/);
    assert.equal(
        withoutComments(en),
        withoutComments(imageSnippet(gen, s.seed, s.axes, { locale: 'fr' }))
    );
});

test('extrait : galerie sans texture, aucun axe imposé, autre taille', () => {
    const gen = load('skyline');
    assert.equal(usesTextures(gen), false);
    const code = imageSnippet(gen, 'skyline-3', {}, { width: 600, height: 375, locale: 'fr' });
    assert.ok(!code.includes('initTextures'));
    assert.ok(code.includes('<canvas id="visualseed" width="600" height="375"></canvas>'));
    assert.ok(code.includes('  const { doc } = resolveGenerator(gen, seed);\n'));
    assert.ok(code.includes("fetch('./visualseed/generators/skyline.json')"));
});

test('extrait : brouillon du Labo, chargé depuis le JSON téléchargé', () => {
    const gen = { id: 'mon-generateur', layers: [{ id: 'fond' }] };
    const fr = imageSnippet(gen, 'a', {}, { draft: true, locale: 'fr' });
    assert.ok(
        fr.includes(
            "  const gen = await (await fetch('./mon-generateur.json')).json(); // JSON téléchargé avec « Télécharger le JSON » dans la galerie\n"
        ),
        fr
    );
    assert.match(
        imageSnippet({ ...gen, id: '' }, 'a', {}, { draft: true }),
        /fetch\('\.\/generateur\.json'\)/
    );
    assert.match(
        imageSnippet(gen, 'a', {}, { draft: true, locale: 'en' }),
        /\/\/ JSON downloaded with “Download the JSON” in the gallery/
    );
});

test('extrait : graines et axes quelconques restent du JavaScript valide', () => {
    const tricky = [
        "l'été",
        'a"b',
        'barre\\oblique',
        '</script><b>',
        'ligne\nsuivante',
        '\u2028',
        '/blog/x?y=1&z=2',
    ];
    for (const s of tricky) {
        const literal = jsString(s);
        assert.equal(new Function(`return ${literal}`)(), s, literal);
        assert.ok(!literal.includes('</') && !literal.includes('\n'), literal);
    }
    const code = imageSnippet(
        load('skyline'),
        "l'été",
        { 'ma-clé': 'x', n: 0.35 },
        { locale: 'fr' }
    );
    assert.ok(code.includes("const seed = 'l\\'été';"), code);
    assert.ok(code.includes("resolveGenerator(gen, seed, { 'ma-clé': 'x', n: 0.35 })"), code);
    // Le script entier se lit comme un module (syntaxe seulement)
    const script = code.split('<script type="module">\n')[1].split('</script>')[0];
    assert.doesNotThrow(
        () => new Function(`return async () => {${script.replace(/^\s*import .*$/gm, '')}}`)
    );
});

// Faille F3 (revérification du 20 novembre 2026)
const PAYLOAD = '</script><script>alert(document.domain)</script><!--';

/** Le code ne contient qu'une fin de script, la sienne, et aucun séparateur de ligne brut. */
function assertSafeScript(code) {
    assert.equal(code.match(/<\/script/gi)?.length, 1, code);
    assert.ok(code.trimEnd().endsWith('</script>'), code);
    assert.ok(!code.includes('<!--'), code);
    assert.ok(!/[\u2028\u2029]/.test(code), 'séparateur de ligne brut');
}

test('F3 : valeur d’axe objet ou tableau, écrite sans fermer le script, valeur intacte', () => {
    const gen = load('skyline');
    for (const value of [{ x: PAYLOAD }, [PAYLOAD, 1, null], { [PAYLOAD]: [{ y: PAYLOAD }] }]) {
        const code = imageSnippet(gen, 's', { palette: value, n: 2 }, { locale: 'fr' });
        assertSafeScript(code);
        const line = code.split('\n').find(l => l.includes('resolveGenerator(gen, seed, '));
        const literal = line.split('resolveGenerator(gen, seed, ')[1].slice(0, -2);
        assert.deepEqual(new Function(`return ${literal}`)(), { palette: value, n: 2 }, literal);
    }
    assert.equal(jsValue({ a: '<b>' }), '{"a":"\\x3Cb>"}');
    assert.equal(jsValue([1, true, null]), '[1,true,null]');
    assert.equal(jsValue(0.35), '0.35');
    assert.equal(jsValue("l'été"), "'l\\'été'");
});

test('F3 : U+2028 et U+2029 échappés, dans une chaîne comme dans un commentaire', () => {
    for (const s of ['a\u2028b', 'a\u2029b', '\u2028</script>\u2029']) {
        const literal = jsString(s);
        assert.ok(!/[\u2028\u2029]/.test(literal), literal);
        assert.equal(new Function(`return ${literal}`)(), s, literal);
        // Dans un commentaire // : la ligne ne se coupe pas
        assert.doesNotThrow(() => new Function(`// ${literal}\nreturn 1`), literal);
        assert.equal(new Function(`// ${literal}\nreturn 1`)(), 1);
        const value = jsValue({ s });
        assert.ok(!/[\u2028\u2029]/.test(value), value);
        assert.deepEqual(new Function(`return ${value}`)(), { s });
    }
    const code = imageSnippet(load('skyline'), 'x\u2028y', { 'a\u2029': 'b\u2028' }, {});
    assertSafeScript(code);
});
