// Vue « Combinaison » du Labo (js/lab-combination.js) : combinaison nettoyée (axes disparus,
// valeurs hors domaine, ordre du générateur, image de vitrine rouverte), image de la galerie,
// valeurs proposées par les menus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveGenerator, pickAxes } from '../js/generator.js';
import {
    inAxisDomain,
    cleanCombination,
    combinationLayers,
    combinationChoices,
    drawnValues,
} from '../js/lab-combination.js';

const root = new URL('../', import.meta.url);
const load = id => JSON.parse(readFileSync(new URL(`generators/${id}.json`, root), 'utf8'));
const manifesto = load('manifesto');

test("domaine d'un axe : ses valeurs (variantes), sa plage (continu)", () => {
    const { composition, inclinaison, densite } = manifesto.axes;
    assert.ok(inAxisDomain(composition, 'grille'));
    assert.ok(!inAxisDomain(composition, 'inconnue'));
    assert.ok(inAxisDomain(inclinaison, 45), 'clé numérique « 45 »');
    assert.ok(inAxisDomain(densite, densite.range.min) && inAxisDomain(densite, densite.range.max));
    assert.ok(!inAxisDomain(densite, densite.range.max + 1));
    assert.ok(!inAxisDomain(densite, String(densite.range.min)), 'un axe continu attend un nombre');
    assert.ok(inAxisDomain({ values: ['a', 'b'] }, 'b'), 'valeurs en liste');
    assert.ok(!inAxisDomain(undefined, 'x') && !inAxisDomain(composition, null));
});

test('combinaison nettoyée : axes disparus et valeurs hors domaine retirés, ordre du générateur', () => {
    const mode = cleanCombination(manifesto, {
        axes: { traits: 'epais', inconnu: 'x', composition: 'nulle-part', palette: 'jaune' },
        from: 1,
    });
    assert.deepEqual(mode, {
        type: 'combination',
        axes: { palette: 'jaune', traits: 'epais' },
        from: 1,
    });
    assert.deepEqual(Object.keys(mode.axes), ['palette', 'traits']);
    assert.equal(
        cleanCombination(manifesto, { axes: {}, from: 99 }).from,
        undefined,
        'image absente'
    );
    assert.deepEqual(cleanCombination({ axes: {} }), { type: 'combination', axes: {} });
});

test('image de la vue = image de la galerie (resolveGenerator), axes absents tirés par la graine', () => {
    for (const s of manifesto.showcase) {
        assert.deepEqual(
            combinationLayers(manifesto, s.seed, s.axes),
            resolveGenerator(manifesto, s.seed, s.axes).doc.layers,
            s.seed
        );
    }
    assert.deepEqual(drawnValues(manifesto, 'dessau'), pickAxes(manifesto, 'dessau'));
});

test("valeurs des menus : celles de l'axe, plus une valeur fixée hors échantillons", () => {
    const { composition, densite } = manifesto.axes;
    assert.deepEqual(combinationChoices(composition), Object.keys(composition.values));
    const samples = combinationChoices(densite);
    assert.ok(samples.length >= 2 && samples.every(v => typeof v === 'number'));
    const odd = samples[0] + 0.5;
    const withOdd = combinationChoices(densite, odd);
    assert.equal(withOdd.length, samples.length + 1);
    assert.deepEqual(
        withOdd,
        [...withOdd].sort((a, b) => a - b),
        'triées'
    );
    assert.deepEqual(combinationChoices(densite, samples[1]), samples, 'déjà proposée');
});
