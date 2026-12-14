/**
 * lab-combination.js — Vue « Combinaison » du panneau Générateur.
 *
 * Une combinaison choisit une valeur pour certains axes ; les autres sont tirés par la graine,
 * comme dans la galerie. L'image est celle que dessine la galerie (resolveGenerator), et une
 * image de vitrine enregistre exactement la même chose : sa graine et ses axes fixés.
 *
 * Mode du panneau : { type: 'combination', axes: { nom: valeur }, from?: n }
 *   axes : axes fixés (un axe absent est tiré par la graine), dans l'ordre des axes du générateur ;
 *   from : image de la vitrine rouverte (index), qui peut être remplacée par l'image affichée.
 */

import { axisSamples, pickAxes, resolveGenerator } from './generator.js';

/** La valeur appartient-elle à l'axe : une de ses valeurs (variantes), ou dans sa plage (continu) ? */
export function inAxisDomain(axis, value) {
    if (!axis || value === null || value === undefined) return false;
    if (Array.isArray(axis.values)) return axis.values.some(v => String(v) === String(value));
    if (axis.values !== undefined) return Object.hasOwn(axis.values, String(value));
    const { min, max } = axis.range ?? {};
    return typeof value === 'number' && value >= Math.min(min, max) && value <= Math.max(min, max);
}

/**
 * Combinaison valide pour ce générateur : axes disparus et valeurs hors domaine retirés
 * (ils redeviennent tirés par la graine), axes dans l'ordre du générateur, `from` gardé si
 * l'image de vitrine existe encore.
 */
export function cleanCombination(gen, mode = {}) {
    const given = mode.axes ?? {};
    const axes = {};
    for (const [name, axis] of Object.entries(gen?.axes ?? {})) {
        if (Object.hasOwn(given, name) && inAxisDomain(axis, given[name])) axes[name] = given[name];
    }
    const out = { type: 'combination', axes };
    if (Number.isInteger(mode.from) && gen?.showcase?.[mode.from]) out.from = mode.from;
    return out;
}

/** Calques de l'image de la galerie pour cette graine et ces axes fixés. */
export function combinationLayers(gen, seed, axes = {}) {
    return resolveGenerator(gen, seed, axes).doc.layers;
}

/** Valeur que la graine tire pour chaque axe (celle d'un axe laissé « tiré par la graine »). */
export function drawnValues(gen, seed) {
    return pickAxes(gen, seed);
}

/**
 * Valeurs proposées pour un axe : les siennes (variantes) ou ses échantillons (continu), plus
 * la valeur fixée si elle n'en fait pas partie (image de vitrine écrite à la main : densité 7).
 */
export function combinationChoices(axis, fixed) {
    const values = axisSamples(axis);
    if (fixed !== undefined && !values.some(v => String(v) === String(fixed))) {
        values.push(fixed);
        if (axis.values === undefined) values.sort((a, b) => a - b);
    }
    return values;
}
