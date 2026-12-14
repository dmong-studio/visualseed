// Palettes du moteur et cohérence des patchs produits par les recettes du Labo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VisualSeed } from '../js/VisualSeed.js';
import { mergePatch, resolveGenerator, validateGenerator } from '../js/generator.js';

test('au moins 30 palettes, chacune avec ses 4 rôles de couleur', () => {
    const names = Object.keys(VisualSeed.PALETTES);
    assert.ok(names.length >= 30, `${names.length} palettes`);
    for (const [name, p] of Object.entries(VisualSeed.PALETTES)) {
        for (const role of ['background', 'accent', 'foreground', 'base']) {
            assert.match(p[role] ?? '', /^#[0-9a-f]{6}$/i, `${name}.${role}`);
        }
    }
    const tones = names.map(n => VisualSeed.paletteTone(VisualSeed.PALETTES[n]));
    assert.ok(tones.includes('dark') && tones.includes('light'));
    assert.equal(VisualSeed.paletteTone({ background: '#000000' }), 'dark');
    assert.equal(VisualSeed.paletteTone({ background: '#ffffff' }), 'light');
});

test('un patch qui crée un objet ne laisse pas de null (layoutModes, sizeField)', () => {
    const layer = { id: 'fond' };
    mergePatch(layer, {
        layoutModes: { 'orthogonal-grid': 100, random: null },
        sizeField: { type: 'radial', angle: null },
    });
    assert.deepEqual(layer, {
        id: 'fond',
        layoutModes: { 'orthogonal-grid': 100 },
        sizeField: { type: 'radial' },
    });

    const existing = { id: 'fond', layoutModes: { random: 100 } };
    mergePatch(existing, { layoutModes: { 'orthogonal-grid': 100, random: null } });
    assert.deepEqual(existing.layoutModes, { 'orthogonal-grid': 100 }, 'remplacement, pas cumul');
});

test('un axe palette au format recette est valide et retire les couleurs explicites', () => {
    const names = Object.keys(VisualSeed.PALETTES);
    const gen = {
        id: 'recette',
        title: 'Recette',
        lang: 'fr',
        engineVersion: 2,
        layers: [
            { id: 'fond', backgroundColor: '#18e7bd', accentColor: '#b53b88' },
            { id: 'voile' },
        ],
        axes: {
            palette: {
                label: 'Palette',
                values: Object.fromEntries(names.map(n => [n, 10])),
                patches: Object.fromEntries(
                    names.map(n => [
                        n,
                        {
                            fond: {
                                palette: n,
                                backgroundColor: null,
                                accentColor: null,
                                foregroundColor: null,
                            },
                            voile: {
                                palette: n,
                                backgroundColor: null,
                                accentColor: null,
                                foregroundColor: null,
                            },
                        },
                    ])
                ),
            },
        },
    };
    assert.deepEqual(validateGenerator(gen), []);
    const { doc } = resolveGenerator(gen, 's', { palette: 'jade' });
    assert.deepEqual(doc.layers[0], { id: 'fond', palette: 'jade' });
});
