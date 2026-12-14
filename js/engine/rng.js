/**
 * engine/rng.js — aléatoire déterministe et résolution des choix (moteur v2).
 */

// FNV-1a → mulberry32
export function createRng(seedStr) {
    let h = 0x811c9dc5;
    for (let i = 0; i < seedStr.length; i++) {
        h ^= seedStr.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    let a = h >>> 0;
    return () => {
        let t = (a += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Flux indépendants : chaque sujet (option, forme n°i, calque…) a son propre
 * générateur. Modifier un paramètre ne redistribue donc pas le reste de l'image.
 *   const S = createStreams(seed); S('pos', 12)() → nombre dans [0, 1[
 */
export function createStreams(seed) {
    const base = String(seed ?? '');
    return (topic, index = '') => createRng(`${base}|${topic}|${index}`);
}

const RANGE_KEYS = new Set(['min', 'max', 'step']);

export function isRange(param) {
    return (
        param !== null &&
        typeof param === 'object' &&
        !Array.isArray(param) &&
        typeof param.min === 'number' &&
        typeof param.max === 'number' &&
        Object.keys(param).every(k => RANGE_KEYS.has(k))
    );
}

/**
 * Formes acceptées :
 *   valeur fixe                       → telle quelle
 *   [a, b, c]                         → tirage uniforme
 *   [{ weight, value }, …]            → tirage pondéré (value | val | shapes)
 *   { min, max, step? }               → plage continue (ou discrète si step)
 *   { "clé": poids, … }               → tirage pondéré, clé numérique convertie
 */
export function resolveChoice(param, rng) {
    if (param === null || param === undefined) return param;

    if (Array.isArray(param)) {
        if (param.length === 0) return null;
        if (param[0] && typeof param[0] === 'object' && param[0].weight !== undefined) {
            const total = param.reduce((sum, item) => sum + item.weight, 0);
            let r = rng() * total;
            for (const item of param) {
                r -= item.weight;
                if (r < 0) return item.value ?? item.val ?? item.shapes;
            }
            const last = param[param.length - 1];
            return last.value ?? last.val ?? last.shapes;
        }
        return param[Math.floor(rng() * param.length)];
    }

    if (isRange(param)) {
        const v = param.min + rng() * (param.max - param.min);
        if (!param.step) return v;
        return Math.min(
            param.max,
            param.min + Math.round((v - param.min) / param.step) * param.step
        );
    }

    if (typeof param === 'object') {
        // Clés triées : le tirage ne dépend pas de l'ordre d'écriture du JSON
        const keys = Object.keys(param).sort();
        if (keys.length === 0 || !keys.every(k => typeof param[k] === 'number')) return param;
        const total = keys.reduce((acc, k) => acc + param[k], 0);
        if (total <= 0) return param;
        let r = rng() * total;
        for (const key of keys) {
            r -= param[key];
            if (r < 0) {
                const num = Number(key);
                return key.trim() !== '' && !Number.isNaN(num) ? num : key;
            }
        }
        const lastKey = keys[keys.length - 1];
        return Number.isNaN(Number(lastKey)) ? lastKey : Number(lastKey);
    }

    return param;
}
