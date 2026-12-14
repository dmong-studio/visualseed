// Traductions d'auteur (blocs i18n) : résolution, avancement, écriture, validateur,
// conservation par la conversion au format Labo et par l'édition des variantes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    generatorText,
    translatableTexts,
    translationProgress,
    translationLocales,
    translationOf,
    setTranslation,
    validateGenerator,
    toPatchForm,
    diffOptions,
    mergePatch,
    resolveGenerator,
} from '../js/generator.js';
import { axisValueText, describeImage } from '../js/generator-view.js';
import { getLocale, setLocale } from '../js/i18n.js';

const root = new URL('../', import.meta.url);
const load = id => JSON.parse(readFileSync(new URL(`generators/${id}.json`, root), 'utf8'));

/** Galerie sans aucune traduction (Herbier sert d'exemple, quel que soit l'avancement des traductions). */
function loadUntranslated(id) {
    const gen = load(id);
    delete gen.i18n;
    for (const axis of Object.values(gen.axes ?? {})) delete axis.i18n;
    for (const item of gen.showcase ?? []) delete item.i18n;
    return gen;
}

/** Exécute fn avec l'interface dans `locale`, puis rétablit la langue d'avant. */
function inLocale(locale, fn) {
    const before = getLocale();
    setLocale(locale, { persist: false });
    try {
        return fn();
    } finally {
        setLocale(before, { persist: false });
    }
}

test('résolution : traduction de l’auteur dans la langue demandée, avec sa langue', () => {
    const gen = load('constellation');
    assert.equal(gen.lang, 'fr');
    const en = path => generatorText(gen, path, 'en');
    assert.deepEqual(en(['title']), { text: 'Constellation', lang: 'en' });
    assert.match(en(['description']).text, /^Orbit systems and stardust/);
    assert.deepEqual(en(['axes', 'densite', 'label']), { text: 'Density', lang: 'en' });
    assert.deepEqual(en(['axes', 'respiration', 'description']), {
        text: 'Shape size follows a halo, a wave or a cloud.',
        lang: 'en',
    });
    assert.deepEqual(en(['axes', 'disposition', 'values', 'nombre-d-or']), {
        text: 'golden ratio',
        lang: 'en',
    });
    assert.deepEqual(en(['showcase', 1, 'caption']), { text: 'Spiral of orbits.', lang: 'en' });
});

test('résolution : repli sur le texte d’origine, dans la langue du générateur', () => {
    const gen = load('constellation');
    // Dans sa propre langue : les originaux
    assert.deepEqual(generatorText(gen, ['title'], 'fr'), { text: 'Constellation', lang: 'fr' });
    assert.deepEqual(generatorText(gen, ['axes', 'disposition', 'values', 'spirale'], 'fr'), {
        text: 'spirale',
        lang: 'fr',
    });
    // Galerie non traduite : l'original, marqué fr, même en anglais
    const herbier = loadUntranslated('herbier');
    assert.deepEqual(generatorText(herbier, ['axes', 'vent', 'label'], 'en'), {
        text: herbier.axes.vent.label,
        lang: 'fr',
    });
    assert.deepEqual(generatorText(herbier, ['axes', 'vent', 'values', 'calme'], 'en'), {
        text: 'calme',
        lang: 'fr',
    });
    // Traduction partielle : ce qui manque reste en français
    const partial = { ...herbier, i18n: { en: { title: 'Herbarium' } } };
    assert.deepEqual(generatorText(partial, ['title'], 'en'), { text: 'Herbarium', lang: 'en' });
    assert.deepEqual(generatorText(partial, ['description'], 'en'), {
        text: herbier.description,
        lang: 'fr',
    });
    // Une valeur numérique n'a pas de langue ; un axe sans nom affiché prend son identifiant
    const tilt = {
        lang: 'fr',
        axes: { inclinaison: { values: [0, 45] } },
    };
    assert.deepEqual(generatorText(tilt, ['axes', 'inclinaison', 'values', 45], 'en'), {
        text: '45',
        lang: null,
    });
    assert.equal(generatorText(tilt, ['axes', 'inclinaison', 'label'], 'en').text, 'inclinaison');
    // Ignorés : traduction vide, bloc dans la langue même du générateur
    const odd = {
        title: 'Titre',
        lang: 'fr',
        i18n: { en: { title: '  ' }, fr: { title: 'Autre' } },
    };
    assert.deepEqual(generatorText(odd, ['title'], 'en'), { text: 'Titre', lang: 'fr' });
    assert.deepEqual(generatorText(odd, ['title'], 'fr'), { text: 'Titre', lang: 'fr' });
});

test('affichage : valeurs traduites par l’auteur, palettes par le dictionnaire', () => {
    const gen = load('constellation');
    inLocale('en', () => {
        assert.deepEqual(axisValueText(gen, 'disposition', 'spirale'), {
            text: 'spiral',
            lang: 'en',
        });
        // Axe de palette : le nom traduit de la palette, sans traduction d'auteur
        assert.deepEqual(axisValueText(gen, 'palette', 'nuit'), { text: 'Night', lang: null });
        const alt = describeImage(gen, 's', {
            palette: 'nuit',
            disposition: 'spirale',
            densite: 9,
        });
        assert.equal(alt, 'Constellation — seed s — Palette: Night, Layout: spiral, Density: 9');
    });
    inLocale('fr', () => {
        assert.deepEqual(axisValueText(gen, 'disposition', 'spirale'), {
            text: 'spirale',
            lang: 'fr',
        });
        assert.equal(
            describeImage(gen, 's', { palette: 'nuit', disposition: 'spirale' }),
            'Constellation — graine s — Palette : Nuit, Disposition : spirale'
        );
    });
});

test('textes à traduire et avancement : palettes, nombres et textes vides exclus', () => {
    const gen = load('constellation');
    const texts = translatableTexts(gen);
    // titre, description, 5 noms d'axes, 2 descriptions, 10 valeurs, 3 légendes
    assert.equal(texts.length, 22);
    assert.ok(!texts.some(({ path }) => path[1] === 'palette' && path[2] === 'values'));
    assert.deepEqual(texts[0], { path: ['title'], original: 'Constellation' });
    assert.deepEqual(texts.at(-1).path, ['showcase', 2, 'caption']);
    assert.deepEqual(translationProgress(gen, 'en'), { done: 22, total: 22 });
    assert.deepEqual(translationProgress(gen, 'fr'), { done: 22, total: 22 }, 'sa propre langue');
    assert.deepEqual(translationLocales(gen), ['en']);

    const herbier = loadUntranslated('herbier');
    const { done, total } = translationProgress(herbier, 'en');
    assert.equal(done, 0);
    assert.equal(total, translatableTexts(herbier).length);
    assert.ok(total > 5);

    // Valeurs numériques (inclinaison) et description vide : rien à traduire
    const lab = {
        title: 'Essai',
        description: '',
        lang: 'en',
        axes: { tilt: { label: 'Tilt', values: { 0: 1, 45: 1 } } },
        showcase: [{ seed: 's', caption: '' }],
    };
    assert.deepEqual(
        translatableTexts(lab).map(e => e.path.join('.')),
        ['title', 'axes.tilt.label']
    );
    assert.deepEqual(translationLocales(lab), ['fr']);
});

test('galeries du dépôt : une galerie traduite en anglais l’est entièrement, et reste valide', () => {
    const ids = JSON.parse(readFileSync(new URL('generators/index.json', root), 'utf8'));
    const translated = ids.map(load).filter(gen => translationProgress(gen, 'en').done > 0);
    assert.ok(translated.some(gen => gen.id === 'constellation'));
    for (const gen of translated) {
        const { done, total } = translationProgress(gen, 'en');
        assert.equal(done, total, `${gen.id} : ${done}/${total}`);
        assert.deepEqual(validateGenerator(gen), [], gen.id);
    }
});

test('écriture : une traduction vide efface la clé et les blocs devenus vides', () => {
    const gen = loadUntranslated('herbier');
    setTranslation(gen, ['title'], 'en', '  Herbarium ');
    setTranslation(gen, ['axes', 'vent', 'values', 'calme'], 'en', 'calm');
    setTranslation(gen, ['showcase', 0, 'caption'], 'en', 'First image');
    assert.deepEqual(gen.i18n, { en: { title: 'Herbarium' } });
    assert.deepEqual(gen.axes.vent.i18n, { en: { values: { calme: 'calm' } } });
    assert.equal(translationOf(gen, ['showcase', 0, 'caption'], 'en'), 'First image');
    assert.equal(translationOf(gen, ['description'], 'en'), '');
    assert.equal(translationProgress(gen, 'en').done, 3);

    setTranslation(gen, ['title'], 'en', '');
    setTranslation(gen, ['axes', 'vent', 'values', 'calme'], 'en', '   ');
    setTranslation(gen, ['showcase', 0, 'caption'], 'en', '');
    assert.ok(!('i18n' in gen));
    assert.ok(!('i18n' in gen.axes.vent));
    assert.ok(!('i18n' in gen.showcase[0]));
    assert.ok(!JSON.stringify(gen).includes('"i18n"'), 'aucune traduction vide dans le JSON');
    assert.deepEqual(validateGenerator(gen), []);
});

test('le validateur signale les traductions orphelines, dans la langue demandée', () => {
    const gen = {
        id: 'orphelines',
        title: 'Orphelines',
        lang: 'fr',
        engineVersion: 2,
        i18n: {
            de: { title: 'Waisen' },
            fr: { title: 'Doublon' },
            en: { title: 'Orphans', titre: 'X', description: 'No description here', origin: 'y' },
        },
        layers: [{ id: 'fond', density: { $axis: 'vent' }, palette: { $axis: 'ton' } }],
        axes: {
            vent: {
                label: 'Vent',
                values: { 3: 1, 6: 1 },
                i18n: { en: { label: 'Wind', values: { 3: 'calm', 9: 'gale' } } },
            },
            ton: {
                label: 'Ton',
                values: ['nuit', 'aube'],
                i18n: { en: { label: '', values: 'nuit' } },
            },
        },
        showcase: [{ seed: 's', caption: 'Légende', i18n: 'en' }],
    };
    const fr = validateGenerator(gen, { locale: 'fr' });
    assert.deepEqual(fr, [
        'i18n.de : langue inconnue (fr, en)',
        'i18n.fr : même langue que le générateur (lang "fr") ; ces textes sont déjà les originaux',
        'i18n.en.titre : champ inconnu (title, description)',
        "i18n.en.description : traduction d'un texte vide ou absent",
        'i18n.en.origin : champ inconnu (title, description)',
        'axe "vent" : i18n.en.values.9 : valeur inconnue',
        'axe "ton" : i18n.en.label : texte non vide attendu',
        'axe "ton" : i18n.en.values : objet attendu',
        'vitrine 1 : i18n : objet attendu, de la forme { "en": { … } }',
    ]);
    const en = validateGenerator(gen, { locale: 'en' });
    assert.equal(en.length, fr.length);
    assert.ok(en.includes('i18n.de: unknown language (fr, en)'));
    assert.ok(en.includes('axis "vent": i18n.en.values.9: unknown value'));
    assert.ok(en.includes('i18n.en.description: translation of an empty or missing text'));
    assert.ok(!en.some(i => fr.includes(i)), 'aucun message laissé en français');
    // Sans ses orphelines, le générateur est valide
    gen.i18n = { en: { title: 'Orphans' } };
    gen.axes.vent.i18n.en.values = { 3: 'calm' };
    gen.axes.ton.i18n = { en: { label: 'Tone' } };
    delete gen.showcase[0].i18n;
    assert.deepEqual(validateGenerator(gen), []);
});

test('conversion vers le format Labo : les traductions sont conservées, sans partage', () => {
    const gen = load('constellation');
    const converted = toPatchForm(gen);
    assert.deepEqual(validateGenerator(converted), []);
    assert.deepEqual(converted.i18n, gen.i18n);
    for (const [name, axis] of Object.entries(gen.axes))
        assert.deepEqual(converted.axes[name].i18n, axis.i18n, name);
    assert.deepEqual(
        converted.showcase.map(s => s.i18n),
        gen.showcase.map(s => s.i18n)
    );
    assert.deepEqual(translationProgress(converted, 'en'), { done: 22, total: 22 });
    // Modifier la copie ne touche pas l'original
    setTranslation(converted, ['axes', 'poussiere', 'values', 'dense'], 'en', 'thick');
    assert.equal(gen.axes.poussiere.i18n.en.values.dense, 'dense');
});

test('Labo : traductions ajoutées à un générateur publié, puis variantes retouchées', () => {
    // Herbier, publié sans traduction, ouvert dans le Labo (conversion), puis traduit
    const gen = toPatchForm(loadUntranslated('herbier'));
    const texts = translatableTexts(gen);
    texts.forEach(({ path, original }) => setTranslation(gen, path, 'en', `EN ${original}`));
    assert.deepEqual(translationProgress(gen, 'en'), { done: texts.length, total: texts.length });

    // Retouche d'une variante, comme le fait le Labo : image affichée (base + valeur) retouchée,
    // puis écart avec la base enregistré comme patch de la valeur
    const [layer] = gen.layers;
    const patches = gen.axes.vent.patches;
    const shown = mergePatch(structuredClone(layer), patches.brise?.[layer.id] ?? {});
    patches.brise = {
        ...patches.brise,
        [layer.id]: diffOptions(layer, { ...shown, layerOpacity: 0.8 }),
    };
    // Retouche de la base
    gen.layers[0] = { ...layer, lineWidth: 2 };

    // Brouillon enregistré puis relu (localStorage), puis publié
    const saved = JSON.parse(JSON.stringify(gen));
    assert.deepEqual(validateGenerator(saved), []);
    assert.deepEqual(translationProgress(saved, 'en'), { done: texts.length, total: texts.length });
    assert.equal(generatorText(saved, ['axes', 'vent', 'values', 'brise'], 'en').text, 'EN brise');
    assert.equal(resolveGenerator(saved, 's', { vent: 'brise' }).doc.layers[0].layerOpacity, 0.8);
    assert.deepEqual(saved.i18n, gen.i18n);
});
