// Langue de l'interface : choix de la langue, traductions, dictionnaires complets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VisualSeed } from '../js/VisualSeed.js';
import {
    DICTIONARIES,
    LOCALES,
    LOCALE_KEY,
    detectLocale,
    environmentLocale,
    getLocale,
    setLocale,
    t,
    translate,
} from '../js/i18n.js';

test('choix de la langue : préférence, puis navigateur, puis anglais', () => {
    assert.deepEqual(LOCALES, ['fr', 'en']);
    // La préférence enregistrée l'emporte sur le navigateur
    assert.equal(detectLocale({ saved: 'en', languages: ['fr-FR'] }), 'en');
    assert.equal(detectLocale({ saved: 'fr', languages: ['en-US'] }), 'fr');
    // Préférence absente ou inconnue : première langue connue du navigateur
    assert.equal(detectLocale({ saved: null, languages: ['fr-CA'] }), 'fr');
    assert.equal(detectLocale({ saved: 'de', languages: ['de-DE', 'fr-FR', 'en'] }), 'fr');
    assert.equal(detectLocale({ languages: ['EN-gb'] }), 'en');
    // Aucune langue connue : anglais
    assert.equal(detectLocale({ languages: ['de-DE', 'ja'] }), 'en');
    assert.equal(detectLocale({ languages: [undefined] }), 'en');
    assert.equal(detectLocale(), 'en');
});

test("choix de la langue : lecture du stockage et du navigateur, sans planter s'ils manquent", ctx => {
    const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const stub = (value, store) => {
        Object.defineProperty(globalThis, 'navigator', { value, configurable: true });
        globalThis.localStorage = store;
    };
    ctx.after(() => {
        if (nav) Object.defineProperty(globalThis, 'navigator', nav);
        else delete globalThis.navigator;
        delete globalThis.localStorage;
    });
    const store = saved => ({ getItem: key => (key === LOCALE_KEY ? saved : null) });

    stub({ languages: ['fr-FR'], language: 'fr-FR' }, store('en'));
    assert.equal(environmentLocale(), 'en');
    stub({ languages: [], language: 'fr-BE' }, store(null));
    assert.equal(environmentLocale(), 'fr');
    stub(
        { languages: ['de'] },
        {
            getItem() {
                throw new Error('stockage interdit');
            },
        }
    );
    assert.equal(environmentLocale(), 'en');
    stub(undefined, undefined);
    assert.equal(environmentLocale(), 'en');
});

test('setLocale : langue connue seulement, utilisable sans DOM', () => {
    const before = getLocale();
    try {
        assert.equal(setLocale('de', { persist: false }), false);
        assert.equal(getLocale(), before);
        assert.equal(setLocale('en', { persist: false }), true);
        assert.equal(t('nav.lab'), 'Lab');
        assert.equal(setLocale('fr', { persist: false }), true);
        assert.equal(t('nav.lab'), 'Labo');
    } finally {
        setLocale(before, { persist: false });
    }
});

test('traduction : interpolation {{nom}} et pluriel selon la langue', () => {
    assert.equal(translate('fr', 'card.seed', { seed: 'a-1' }), 'graine a-1');
    assert.equal(translate('en', 'card.seed', { seed: 'a-1' }), 'seed a-1');
    assert.equal(
        translate('en', 'card.alt', { title: 'Herbier', seed: 's', axes: 'Vent: calme' }),
        'Herbier — seed s — Vent: calme'
    );
    // Paramètre absent : le repère reste visible
    assert.equal(translate('fr', 'card.seed'), 'graine {{seed}}');
    // Pluriel : 0 et 1 au singulier en français, 1 seul au singulier en anglais
    assert.equal(translate('fr', 'card.valuesCount', { count: 0 }), '0 valeur');
    assert.equal(translate('fr', 'card.valuesCount', { count: 1 }), '1 valeur');
    assert.equal(translate('fr', 'card.valuesCount', { count: 7 }), '7 valeurs');
    assert.equal(translate('en', 'card.valuesCount', { count: 0 }), '0 values');
    assert.equal(translate('en', 'card.valuesCount', { count: 1 }), '1 value');
    assert.equal(translate('en', 'gallery.axesCount', { count: 4 }), '4 axes');
});

test("clé absente : repli sur l'anglais, puis sur la clé", ctx => {
    DICTIONARIES.en.essai = { seulement: 'English only {{n}}' };
    ctx.after(() => delete DICTIONARIES.en.essai);
    assert.equal(translate('fr', 'essai.seulement', { n: 2 }), 'English only 2');
    assert.equal(translate('fr', 'essai.inexistant'), 'essai.inexistant');
    assert.equal(translate('fr', 'essai.inexistant', {}, 'défaut'), 'défaut');
    assert.equal(translate('xx', 'nav.lab'), 'Lab', 'langue inconnue : anglais');
    // Une rubrique entière n'est pas une traduction
    assert.equal(translate('fr', 'nav'), 'nav');
});

/** Chemins des entrées d'un dictionnaire, avec les {{paramètres}} de chacune. */
function entries(node, prefix = '', out = new Map()) {
    const isPlural = typeof node?.other === 'string';
    if (typeof node === 'string' || isPlural) {
        const texts = isPlural ? Object.values(node) : [node];
        const params = new Set(
            texts.flatMap(s => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]))
        );
        out.set(prefix, [...params].sort().join(','));
        return out;
    }
    for (const [k, v] of Object.entries(node)) entries(v, prefix ? `${prefix}.${k}` : k, out);
    return out;
}

test('dictionnaires : mêmes clés et mêmes paramètres en français et en anglais', () => {
    const fr = entries(DICTIONARIES.fr);
    const en = entries(DICTIONARIES.en);
    assert.deepEqual([...fr.keys()].sort(), [...en.keys()].sort());
    for (const [key, params] of fr) assert.equal(en.get(key), params, key);
    for (const [key] of fr) {
        assert.notEqual(translate('fr', key, { count: 2 }), '', key);
        assert.notEqual(translate('en', key, { count: 2 }), '', key);
    }
});

test('chaque paramètre du moteur a un nom dans chaque langue, et seulement eux', () => {
    const engine = {
        shapes: VisualSeed.SHAPE_TYPES,
        layouts: VisualSeed.LAYOUT_MODES,
        rotations: VisualSeed.ROTATION_MODES,
        blends: VisualSeed.BLEND_MODES,
        anchors: Object.keys(VisualSeed.ORIGIN_ANCHORS),
    };
    for (const locale of LOCALES) {
        for (const [group, ids] of Object.entries(engine)) {
            const names = DICTIONARIES[locale].params[group];
            assert.deepEqual(Object.keys(names).sort(), [...ids].sort(), `${locale} ${group}`);
            for (const id of ids) assert.ok(names[id].trim(), `${locale} ${group}.${id}`);
        }
        assert.ok(DICTIONARIES[locale].params.textures.none, locale);
    }
});

test('noms de valeurs créés par les recettes : identifiants distincts dans chaque langue', () => {
    // Le Labo réduit la traduction à un identifiant (minuscules, sans accents ni espaces)
    const slug = s =>
        s
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    for (const locale of LOCALES) {
        const d = DICTIONARIES[locale];
        const groups = [
            ...Object.values(d.labGenerator.recipeValues).map(Object.values),
            Object.values(d.params.textures),
            Object.values(d.params.anchors),
            ['source-over', 'multiply', 'screen', 'overlay', 'soft-light', 'difference'].map(
                m => d.params.blends[m]
            ),
        ];
        for (const names of groups) {
            const ids = names.map(slug);
            assert.ok(
                ids.every(Boolean),
                `${locale} : nom vide après réduction (${names.join(', ')})`
            );
            assert.equal(new Set(ids).size, ids.length, `${locale} : ${ids.join(', ')}`);
        }
    }
    assert.equal(slug(DICTIONARIES.fr.labGenerator.created.title), 'mon-generateur');
    assert.equal(slug(DICTIONARIES.en.labGenerator.created.title), 'my-generator');
});

test('chaque palette du moteur a un nom dans chaque langue, et seulement elles', () => {
    const ids = Object.keys(VisualSeed.PALETTES).sort();
    assert.equal(ids.length, 42);
    for (const locale of LOCALES) {
        assert.deepEqual(Object.keys(DICTIONARIES[locale].palettes).sort(), ids, locale);
        for (const id of ids)
            assert.ok(DICTIONARIES[locale].palettes[id].trim(), `${locale} ${id}`);
    }
});
