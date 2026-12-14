/**
 * engine/limits.js — plafonds de coût (axe A4 de la mise en ligne du Labo, 20 novembre 2026).
 *
 * Un générateur ou un document peut demander assez de travail pour figer un onglet, ou faire
 * planter Node par mémoire épuisée (une densité de 1e6, une plage d'axe de -1e308 à 1e308, un
 * bruit de fréquence 30 000, 1e8 échantillons). Ces plafonds bornent ce travail :
 *  - le moteur ramène une valeur au plafond (et une valeur non finie à son défaut) ;
 *  - le validateur signale le dépassement, avant de résoudre le moindre document ;
 *  - le Labo et les pages refusent, avec un message, ce qui gèlerait l'interface.
 *
 * Valeurs choisies nettement au-dessus des 58 galeries (mesurées le 20 novembre 2026, entre
 * parenthèses le plus grand relevé) : aucune image existante ne change.
 */
export const LIMITS = Object.freeze({
    /** Densité d'un calque : formes = densité × 5 (160, Pointillisme ; curseur du Labo : 1000). */
    density: 2000,
    /**
     * Formes dessinées dans une image, tous calques confondus (1 047, Aurore polaire) : sans lui,
     * 50 calques à densité 2000 font 500 000 formes (2,6 s et 17 Mo en SVG par image). Le moteur
     * s'arrête au plafond ; les calques suivants gardent leur fond et leur dégradé.
     */
    shapes: 20000,
    /** Calques d'un document (15, Pluie). */
    layers: 50,
    /** Axes d'un générateur (7, Feux d'artifice). */
    axes: 30,
    /** Valeurs d'un axe discret (42, ArToKaPiTal). */
    axisValues: 200,
    /** Échantillons d'un axe continu, `samples` (7, Manifesto). */
    samples: 50,
    /** Bornes d'une plage d'axe, en valeur absolue (1 à 160). */
    rangeBound: 1e6,
    /** Fréquence du bruit d'un champ de taille, `sizeField.scale` (7, Newsprint). */
    noiseScale: 100,
    /** Nombres d'un motif de pointillés, `lineDash` (12, Vortex). */
    lineDash: 64,
    /** Arrêts d'un dégradé de calque, `layerGradient.stops` (4, Feux d'artifice). */
    gradientStops: 64,
    /** Taille d'un générateur ou d'un document JSON, en octets (80 Ko, Vortex ; serveur local : 2 Mo). */
    jsonBytes: 2 * 1024 * 1024,
});

/** Nombre fini, ramené à [min, max] ; une valeur non finie (NaN, ±Infinity) donne `fallback`. */
export function capNumber(value, max, fallback, min = -Infinity) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, value));
}

/** Taille d'un texte en octets UTF-8 (sans le copier). */
export function utf8Bytes(text) {
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c < 0x80) bytes += 1;
        else if (c < 0x800) bytes += 2;
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
            bytes += 4; // paire de substitution : un caractère de 4 octets
            i++;
        } else bytes += 3;
    }
    return bytes;
}
