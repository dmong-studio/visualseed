/**
 * generator.js — Générateurs : une ADN (calques v2) + des axes de variation déclarés.
 *
 * Format (voir generators/*.json) :
 * {
 *   id, title, description,
 *   lang: "fr",                             // langue des textes de l'auteur (title, description,
 *                                           // noms d'axes et de valeurs, légendes)
 *   i18n: { en: { title, description } },   // traductions de ces textes (facultatif, voir plus bas)
 *   engineVersion: 2,
 *   axes: {
 *     <nom>: { label, description?, values: [..] | { valeur: poids }, default?,
 *              i18n?: { en: { label?, description?, values?: { <valeur>: "nom affiché" } } } }
 *          | { label, range: { min, max, step? }, samples?: 5, default?,
 *              i18n?: { en: { label?, description? } } }
 *   },
 *   layers: [ { id, ...options v2 } ],      // les options peuvent référencer un axe :
 *                                           //   { "$axis": "trame" }
 *                                           //   { "$axis": "trame", "map": { "fine": 16, "grosse": 6 }, "default": 10 }
 *                                           //   { "$axis": "palette", "from": "palettes", "field": "accent" }
 *                                           // null après résolution = option absente
 *   defs: { palettes: { <valeur>: {...} } }, // tables partagées, lues avec "from" (+ "field")
 *   showcase: [ { seed, axes?: { <nom>: valeur }, caption?, i18n?: { en: { caption } } } ]
 * }
 *
 * Traductions d'auteur : un bloc i18n, facultatif, donne les textes de son objet dans une
 * autre langue que `lang`. Une valeur d'axe garde sa clé (l'identifiant, utilisé partout
 * ailleurs) et reçoit seulement un nom affiché. Un texte sans traduction s'affiche dans sa
 * langue d'origine (generatorText). Les valeurs d'un axe de palette (isPaletteAxis) n'ont
 * pas à être traduites : elles s'affichent avec le nom traduit des palettes.
 *
 * Deux autres façons de relier un axe aux calques, produites par le Labo :
 *   patches : { <valeur>: { <id de calque>: { ...options modifiées } } }
 *             (fusion profonde dans le calque ; null supprime une option)
 *   targets : [ { layer: <id>, path: "layoutTransform.rotation" } ]
 *             (la valeur de l'axe est écrite telle quelle à cet endroit)
 * Ordre d'application : placeholders $axis, puis patches et targets dans l'ordre des axes.
 *
 * Les axes sont tirés à partir de la graine (un flux par axe) puis substitués :
 * le document obtenu est un document v2 ordinaire. Imposer la valeur d'un axe
 * ne change que ce qui en dépend (base des bandes « anatomie »).
 */

import { VisualSeed } from './VisualSeed.js';
import { createRng, createStreams, resolveChoice, isRange } from './engine/rng.js';
import { LIMITS, utf8Bytes } from './engine/limits.js';
import { LOCALES, getLocale, translate } from './i18n.js';

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Propriété propre d'un objet (ou d'un tableau), sinon undefined. Les tables d'un générateur
 * (map, defs, patches, valeurs imposées) sont lues ainsi : `table[nom]` trouverait aussi
 * les noms que tout objet hérite (« constructor », « toString », « __proto__ »…), des
 * fonctions qui font planter le rendu.
 */
const hasOwnKey = (obj, key) => obj !== null && typeof obj === 'object' && Object.hasOwn(obj, key);
const ownValue = (obj, key) => (hasOwnKey(obj, key) ? obj[key] : undefined);

/** Identifiants refusés : generators/index.json est la liste des galeries. */
export const RESERVED_IDS = Object.freeze(['index']);

/**
 * Clés jamais recopiées depuis un générateur : écrites dans un objet, elles changeraient son
 * prototype, voire celui de tous les objets de la page (`{"__proto__": {…}}` dans un patch).
 * Le validateur les signale ; les fonctions qui recopient des clés du JSON les ignorent.
 */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const isUnsafeKey = key => UNSAFE_KEYS.has(key);

/** Chemins des clés interdites d'un générateur (« axes.a.patches.v.fond.__proto__ »). */
function unsafeKeyPaths(node, path = '', out = []) {
    if (Array.isArray(node)) node.forEach((x, i) => unsafeKeyPaths(x, `${path}[${i}]`, out));
    else if (isPlainObject(node)) {
        for (const key of Object.keys(node)) {
            const at = path ? `${path}.${key}` : key;
            if (isUnsafeKey(key)) out.push(at);
            else unsafeKeyPaths(node[key], at, out);
        }
    }
    return out;
}

/**
 * Structure d'un générateur : objets et listes là où le code les lit. Retourne des paires
 * [clé du validateur, paramètres] ; vide si la structure permet de lire le reste sans planter.
 */
export function structureIssues(gen) {
    const out = [];
    const object = (v, path) => {
        if (v !== undefined && !isPlainObject(v)) out.push(['structObject', { path }]);
        return isPlainObject(v);
    };
    const list = (v, path) => {
        if (v !== undefined && !Array.isArray(v)) out.push(['structList', { path }]);
        return Array.isArray(v);
    };
    if (!isPlainObject(gen)) return [['notObject', {}]];
    if (list(gen.layers, 'layers'))
        gen.layers.forEach((layer, i) => {
            if (!isPlainObject(layer) || '$axis' in layer)
                out.push(['structObject', { path: `layers[${i}]` }]);
        });
    object(gen.defs, 'defs');
    if (object(gen.axes, 'axes')) {
        for (const [name, axis] of Object.entries(gen.axes)) {
            if (!isPlainObject(axis)) continue; // signalé plus loin (axisNoDomain)
            if (object(axis.patches, `axes.${name}.patches`))
                for (const [value, patch] of Object.entries(axis.patches)) {
                    const at = `axes.${name}.patches.${value}`;
                    if (object(patch, at))
                        for (const [layer, p] of Object.entries(patch)) object(p, `${at}.${layer}`);
                }
            if (list(axis.targets, `axes.${name}.targets`))
                axis.targets.forEach((t, i) => object(t ?? null, `axes.${name}.targets[${i}]`));
        }
    }
    if (list(gen.showcase, 'showcase'))
        gen.showcase.forEach((s, i) => {
            if (object(s ?? null, `showcase[${i}]`)) object(s.axes, `showcase[${i}].axes`);
        });
    return out;
}

/**
 * Plafonds de coût d'un générateur (engine/limits.js), vérifiés sans résoudre de document :
 * taille du JSON, nombre de calques et d'axes, valeurs et échantillons d'un axe, bornes des
 * plages. Retourne des paires [clé du validateur, paramètres]. La structure doit être valide.
 */
export function costIssues(gen) {
    const out = [];
    const bytes = utf8Bytes(JSON.stringify(gen) ?? '');
    if (bytes > LIMITS.jsonBytes)
        out.push(['tooLarge', { size: Math.ceil(bytes / 1024), max: LIMITS.jsonBytes / 1024 }]);
    const layers = gen.layers?.length ?? 0;
    if (layers > LIMITS.layers) out.push(['layersMax', { count: layers, max: LIMITS.layers }]);
    const axes = Object.entries(gen.axes ?? {});
    if (axes.length > LIMITS.axes) out.push(['axesMax', { count: axes.length, max: LIMITS.axes }]);
    for (const [name, axis] of axes) {
        if (!isPlainObject(axis)) continue;
        const values = Array.isArray(axis.values)
            ? axis.values.length
            : isPlainObject(axis.values)
              ? Object.keys(axis.values).length
              : 0;
        if (values > LIMITS.axisValues)
            out.push(['axisValuesMax', { axis: name, count: values, max: LIMITS.axisValues }]);
        if (typeof axis.samples === 'number' && axis.samples > LIMITS.samples)
            out.push(['axisSamplesMax', { axis: name, count: axis.samples, max: LIMITS.samples }]);
        if (isPlainObject(axis.range))
            for (const field of ['min', 'max', 'step']) {
                const v = axis.range[field];
                if (typeof v === 'number' && Math.abs(v) > LIMITS.rangeBound)
                    out.push([
                        'axisRangeMax',
                        { axis: name, field, value: v, max: LIMITS.rangeBound },
                    ]);
            }
    }
    return out;
}

// ---------------------------------------------------------------------------
// DONNÉES NON FIABLES (axe A3 : brouillon du Labo, image envoyée au Labo, JSON collé)
// ---------------------------------------------------------------------------

/**
 * Lit un texte JSON venu d'une source non fiable (stockage du navigateur, que toute page de la
 * même origine peut écrire ; texte collé) : au plus 2 Mo, lisible, un objet. Les clés
 * interdites d'un document (`kind: 'document'`) sont retirées ; celles d'un générateur restent,
 * pour que le validateur les signale (le code les ignore partout, faille F2).
 * @returns {{ value: object } | { error: string, code: string, detail?: string }} error : raison
 *   du refus, traduite ; code : 'tooLarge', 'unreadable' (detail : message de JSON.parse) ou
 *   'notObject'
 */
export function readUntrustedJson(text, { kind = 'generator', locale = getLocale() } = {}) {
    const refuse = (code, params = {}, detail) => ({
        error: translate(locale, `untrusted.${code}`, params),
        code,
        ...(detail !== undefined && { detail }),
    });
    if (typeof text !== 'string') return refuse('notObject');
    const bytes = utf8Bytes(text);
    if (bytes > LIMITS.jsonBytes)
        return refuse('tooLarge', { size: Math.ceil(bytes / 1024), max: LIMITS.jsonBytes / 1024 });
    let value;
    try {
        value = JSON.parse(text);
    } catch (e) {
        return refuse('unreadable', { message: e.message }, e.message);
    }
    if (!isPlainObject(value)) return refuse('notObject');
    if (kind === 'document') withoutUnsafeKeys(value);
    return { value };
}

/**
 * Ce qui empêche d'ouvrir un générateur non fiable sans risque : structure (ce qui ferait
 * planter le rendu), calques absents, plafonds de coût (ce qui gèlerait la page). Les autres
 * messages du validateur n'empêchent pas l'ouverture (un brouillon en cours peut en avoir).
 * @returns {string[]} messages traduits (vide : le générateur peut être ouvert)
 */
export function generatorIntakeIssues(gen, { locale = getLocale() } = {}) {
    const tr = (key, params) => translate(locale, `validator.${key}`, params);
    const structure = structureIssues(gen);
    if (structure.length) return structure.map(([key, params]) => tr(key, params));
    if (!Array.isArray(gen.layers) || gen.layers.length === 0) return [tr('noLayers')];
    return costIssues(gen).map(([key, params]) => tr(key, params));
}

/**
 * Même chose pour un document (image du Labo) : { seed, layers }, { seed, options } ou les
 * options d'un calque. Structure des calques, nombre de calques, plafonds de chaque calque.
 * @returns {string[]} messages traduits (vide : le document peut être ouvert)
 */
export function documentIssues(doc, { locale = getLocale() } = {}) {
    const tr = (key, params) => translate(locale, `validator.${key}`, params);
    const out = [];
    if (!isPlainObject(doc)) return [tr('notObject')];
    let layers = [doc.options ?? doc];
    if (doc.layers !== undefined) {
        if (!Array.isArray(doc.layers)) return [tr('structList', { path: 'layers' })];
        doc.layers.forEach((layer, i) => {
            if (!isPlainObject(layer)) out.push(tr('structObject', { path: `layers[${i}]` }));
        });
        if (doc.layers.length > LIMITS.layers)
            out.push(tr('layersMax', { count: doc.layers.length, max: LIMITS.layers }));
        if (doc.layers.length) layers = doc.layers;
    }
    if (doc.options !== undefined && !isPlainObject(doc.options))
        out.push(tr('structObject', { path: 'options' }));
    if (out.length) return out;
    for (const layer of layers)
        checkCostOptions(layer, (key, params) =>
            out.push(
                tr('where', {
                    where: tr('layerWhere', { layer: layer.id ?? '?' }),
                    message: tr(key, params),
                })
            )
        );
    return out;
}

/** Valeurs possibles d'un axe (discrètes) ou échantillons régulièrement espacés (plage). */
export function axisSamples(axis, count) {
    if (axis.values !== undefined) {
        return Array.isArray(axis.values)
            ? [...axis.values]
            : Object.keys(axis.values).map(parseKey);
    }
    const { min, max, step } = axis.range;
    // Plafond de coût (engine/limits.js) : `samples: 1e8` épuisait la mémoire
    const n = Math.min(LIMITS.samples, Math.max(2, count ?? axis.samples ?? 5));
    return Array.from({ length: n }, (_, i) => {
        const v = min + ((max - min) * i) / (n - 1);
        // Arrondi décimal propre (0.35 et non 0.35000000000000003 pour un pas de 0.05)
        return step
            ? Number((Math.round(v / step) * step).toFixed(10))
            : Math.round(v * 1000) / 1000;
    });
}

function parseKey(key) {
    const num = Number(key);
    return key.trim() !== '' && !Number.isNaN(num) ? num : key;
}

/** Valeur de chaque axe pour une graine ; `overrides` impose certaines valeurs. */
export function pickAxes(gen, seed, overrides = {}) {
    const S = createStreams(seed);
    const values = {};
    for (const [name, axis] of Object.entries(gen.axes ?? {})) {
        values[name] = hasOwnKey(overrides, name)
            ? overrides[name]
            : resolveChoice(axis?.values ?? axis?.range, S('axis', name));
    }
    return values;
}

function lookupAxisRef(ref, value, defs) {
    if (ref.from) {
        const entry = ownValue(ownValue(defs, ref.from), String(value));
        const out = ref.field ? ownValue(entry, ref.field) : entry;
        return out ?? ref.default ?? null;
    }
    if (ref.map) return ownValue(ref.map, String(value)) ?? ref.default ?? null;
    return value;
}

function substitute(node, axes, defs, refs) {
    if (Array.isArray(node)) return node.map(n => substitute(n, axes, defs, refs));
    if (!isPlainObject(node)) return node;
    if ('$axis' in node) {
        refs?.add(node.$axis);
        return structuredClone(lookupAxisRef(node, ownValue(axes, node.$axis), defs) ?? null);
    }
    const out = {};
    for (const [k, v] of Object.entries(node)) {
        if (isUnsafeKey(k)) continue;
        const r = substitute(v, axes, defs, refs);
        if (r !== null && r !== undefined) out[k] = r;
    }
    return out;
}

/**
 * @returns {{ doc: object, axes: object }} doc : document v2 prêt pour VisualSeed.render
 */
export function resolveGenerator(gen, seed, overrides = {}) {
    const axes = pickAxes(gen, seed, overrides);
    const layers = substitute(gen.layers, axes, gen.defs);
    applyAxisLinks(gen, layers, axes);
    return { doc: { engineVersion: gen.engineVersion ?? VisualSeed.ENGINE_VERSION, layers }, axes };
}

function applyAxisLinks(gen, layers, axes) {
    for (const name of Object.keys(gen.axes ?? {})) applyAxisValue(gen, layers, name, axes[name]);
}

/**
 * Applique en place, sur des calques, les patches et targets d'un seul axe pour une valeur.
 * Sur les calques de base d'un générateur au format Labo, on obtient l'image
 * « base + cette valeur » (ce que le Labo affiche en éditant la valeur).
 */
export function applyAxisValue(gen, layers, name, value) {
    const axis = ownValue(gen.axes, name);
    if (!isPlainObject(axis)) return layers;
    const byId = new Map(layers.filter(isPlainObject).map(l => [l.id, l]));
    const patch = ownValue(axis.patches, String(value));
    if (patch) {
        for (const [layerId, layerPatch] of Object.entries(patch)) {
            const layer = byId.get(layerId);
            if (layer) mergePatch(layer, layerPatch);
        }
    }
    for (const t of axis.targets ?? []) {
        const layer = byId.get(t.layer);
        if (layer) setPath(layer, t.path, value);
    }
    return layers;
}

/** Valeur « de base » d'un axe : default, sinon première valeur (ou minimum). */
export function axisBaseValue(axis) {
    if (axis.default !== undefined) return axis.default;
    return axis.values !== undefined ? axisSamples(axis)[0] : axis.range.min;
}

/**
 * Axe de palette : toutes ses valeurs sont des palettes du moteur, et chacune devient
 * réellement l'option `palette` d'au moins un calque (par un placeholder $axis, une
 * target ou un patch), les autres axes restant à leur valeur de base. Ses valeurs
 * s'affichent alors avec le nom traduit des palettes ; celles des autres axes
 * (ex. Herbier « Vent » : calme, brise, tempete) restent telles que l'auteur les a écrites.
 */
export function isPaletteAxis(gen, name) {
    const axis = gen.axes?.[name];
    if (axis?.values === undefined) return false;
    const values = axisSamples(axis);
    const isPalette = v => typeof v === 'string' && Object.hasOwn(VisualSeed.PALETTES, v);
    if (values.length === 0 || !values.every(isPalette)) return false;
    const base = Object.fromEntries(
        Object.entries(gen.axes).map(([n, a]) => [n, axisBaseValue(a)])
    );
    return values.every(v =>
        resolveGenerator(gen, 'palette', { ...base, [name]: v }).doc.layers.some(
            l => l.palette === v
        )
    );
}

// ---------------------------------------------------------------------------
// TEXTES DE L'AUTEUR ET TRADUCTIONS
// Un texte est désigné par son chemin :
//   ['title'], ['description']
//   ['axes', nom, 'label'], ['axes', nom, 'description'], ['axes', nom, 'values', valeur]
//   ['showcase', i, 'caption']
// ---------------------------------------------------------------------------

/** Champs que le bloc i18n de chaque objet peut traduire. */
export const TRANSLATABLE_FIELDS = {
    generator: ['title', 'description'],
    axis: ['label', 'description', 'values'],
    showcase: ['caption'],
};

const isText = v => typeof v === 'string' && v.trim() !== '';

/** Objet qui porte le bloc i18n d'un texte, champ, clé de valeur et texte d'origine. */
function textSlot(gen, path) {
    const [head, id, field, value] = path;
    if (head === 'axes') {
        const axis = gen.axes?.[id];
        if (field === 'values') return { owner: axis, field, key: String(value), original: value };
        // Un axe sans nom affiché est désigné par son identifiant
        return {
            owner: axis,
            field,
            original: field === 'label' ? (axis?.label ?? id) : axis?.[field],
        };
    }
    if (head === 'showcase') {
        const item = gen.showcase?.[id];
        return { owner: item, field, original: item?.[field] };
    }
    return { owner: gen, field: head, original: gen[head] };
}

/** Traduction enregistrée (texte non vide), sinon undefined. */
function storedTranslation({ owner, field, key }, locale) {
    const block = isPlainObject(owner?.i18n) ? owner.i18n[locale] : undefined;
    if (!isPlainObject(block)) return undefined;
    const text =
        key === undefined
            ? block[field]
            : isPlainObject(block.values)
              ? block.values[key]
              : undefined;
    return isText(text) ? text : undefined;
}

/**
 * Texte d'un générateur dans la langue `locale` : { text, lang }. La traduction de l'auteur
 * si elle existe (lang = locale), sinon le texte d'origine (lang = gen.lang ; null pour une
 * valeur numérique, qui n'a pas de langue).
 */
export function generatorText(gen, path, locale = getLocale()) {
    const slot = textSlot(gen, path);
    const translated = locale !== gen.lang ? storedTranslation(slot, locale) : undefined;
    if (translated !== undefined) return { text: translated, lang: locale };
    const { original } = slot;
    return {
        text: original === undefined || original === null ? '' : String(original),
        lang: typeof original === 'string' ? (gen.lang ?? null) : null,
    };
}

/**
 * Textes à traduire, dans l'ordre d'affichage : titre, description, puis pour chaque axe son
 * nom, sa description et ses valeurs, puis les légendes de la vitrine. Chaque entrée :
 * { path, original }. N'en font pas partie : les textes vides, les valeurs numériques et
 * celles d'un axe de palette. Avec `locale`, s'y ajoutent les traductions dans cette langue
 * dont le texte d'origine est vide ({ path, original: '', orphan: true }), pour pouvoir les effacer.
 */
export function translatableTexts(gen, { locale } = {}) {
    const out = [];
    const add = path => {
        const slot = textSlot(gen, path);
        if (isText(slot.original)) out.push({ path, original: slot.original });
        else if (locale && storedTranslation(slot, locale) !== undefined)
            out.push({ path, original: '', orphan: true });
    };
    add(['title']);
    add(['description']);
    for (const [name, axis] of Object.entries(gen.axes ?? {})) {
        add(['axes', name, 'label']);
        add(['axes', name, 'description']);
        if (axis.values !== undefined && !isPaletteAxis(gen, name)) {
            for (const v of axisSamples(axis))
                if (typeof v === 'string') add(['axes', name, 'values', v]);
        }
    }
    (gen.showcase ?? []).forEach((_, i) => add(['showcase', i, 'caption']));
    return out;
}

/** Avancement de la traduction dans `locale` : { done, total } (tout est fait dans gen.lang). */
export function translationProgress(gen, locale, texts = translatableTexts(gen)) {
    const total = texts.length;
    if (locale === gen.lang) return { done: total, total };
    const done = texts.filter(
        ({ path }) => storedTranslation(textSlot(gen, path), locale) !== undefined
    ).length;
    return { done, total };
}

/** Traduction enregistrée d'un texte dans `locale`, '' s'il n'y en a pas. */
export function translationOf(gen, path, locale) {
    return storedTranslation(textSlot(gen, path), locale) ?? '';
}

/** Langues dans lesquelles l'auteur peut traduire son générateur : toutes sauf la sienne. */
export function translationLocales(gen) {
    return LOCALES.filter(locale => locale !== gen.lang);
}

/**
 * Écrit la traduction d'un texte, ou l'efface si `text` est vide. Les blocs devenus vides
 * sont retirés : une traduction vide n'est jamais écrite dans le JSON.
 */
export function setTranslation(gen, path, locale, text) {
    const { owner, field, key } = textSlot(gen, path);
    if (!isPlainObject(owner)) return gen;
    const value = String(text ?? '').trim();
    if (value) {
        if (!isPlainObject(owner.i18n)) owner.i18n = {};
        if (!isPlainObject(owner.i18n[locale])) owner.i18n[locale] = {};
        const block = owner.i18n[locale];
        if (key === undefined) block[field] = value;
        else {
            if (!isPlainObject(block.values)) block.values = {};
            block.values[key] = value;
        }
        return gen;
    }
    const block = isPlainObject(owner.i18n) ? owner.i18n[locale] : undefined;
    if (!isPlainObject(block)) return gen;
    if (key === undefined) delete block[field];
    else if (isPlainObject(block.values)) {
        delete block.values[key];
        if (Object.keys(block.values).length === 0) delete block.values;
    }
    if (Object.keys(block).length === 0) delete owner.i18n[locale];
    if (Object.keys(owner.i18n).length === 0) delete owner.i18n;
    return gen;
}

// ---------------------------------------------------------------------------
// PATCHS (variantes capturées dans le Labo)
// ---------------------------------------------------------------------------

/** Différence minimale pour passer de `base` à `current` (null = option supprimée). */
export function diffOptions(base, current) {
    const patch = {};
    for (const key of new Set([...Object.keys(base ?? {}), ...Object.keys(current ?? {})])) {
        if (isUnsafeKey(key)) continue;
        const a = base?.[key],
            b = current?.[key];
        if (b === undefined) {
            if (a !== undefined) patch[key] = null;
        } else if (isPlainObject(a) && isPlainObject(b)) {
            const sub = diffOptions(a, b);
            if (Object.keys(sub).length) patch[key] = sub;
        } else if (JSON.stringify(a) !== JSON.stringify(b)) {
            patch[key] = structuredClone(b);
        }
    }
    return patch;
}

/** Applique un patch en place (fusion profonde, null supprime ; clés interdites ignorées). */
export function mergePatch(target, patch) {
    for (const [key, v] of Object.entries(patch)) {
        if (isUnsafeKey(key)) continue;
        if (v === null) delete target[key];
        else if (isPlainObject(v) && isPlainObject(target[key])) mergePatch(target[key], v);
        else target[key] = withoutNulls(structuredClone(v));
    }
    return target;
}

/**
 * Un objet nouvellement posé ne garde ni ses null (qui signifient « absent ») ni ses clés
 * interdites (recopiées telles quelles plus loin, elles changeraient un prototype).
 */
function withoutNulls(v) {
    if (Array.isArray(v)) return withoutUnsafeKeys(v);
    if (!isPlainObject(v)) return v;
    for (const [k, x] of Object.entries(v)) {
        if (x === null || isUnsafeKey(k)) delete v[k];
        else withoutNulls(x);
    }
    return v;
}

/** Retire en place les clés interdites, à toute profondeur (tableaux compris). */
function withoutUnsafeKeys(v) {
    if (Array.isArray(v)) v.forEach(withoutUnsafeKeys);
    else if (isPlainObject(v))
        for (const [k, x] of Object.entries(v)) {
            if (isUnsafeKey(k)) delete v[k];
            else withoutUnsafeKeys(x);
        }
    return v;
}

/** Écrit `value` au chemin « a.b.c » ; un chemin qui passe par une clé interdite est ignoré. */
function setPath(obj, path, value) {
    const keys = String(path).split('.');
    if (keys.some(isUnsafeKey)) return;
    let node = obj;
    for (const k of keys.slice(0, -1)) {
        if (!isPlainObject(node[k])) node[k] = {};
        node = node[k];
    }
    node[keys[keys.length - 1]] = structuredClone(value);
}

/**
 * Convertit un générateur quelconque (placeholders $axis, defs…) en forme éditable
 * par le Labo : calques de base + patches par valeur + targets pour les plages.
 * Le rendu est identique pour toute graine (vérifié par les tests).
 */
export function toPatchForm(gen) {
    const axes = gen.axes ?? {};
    const baseValues = Object.fromEntries(
        Object.entries(axes).map(([n, a]) => [n, axisBaseValue(a)])
    );
    const resolveWith = over => {
        const values = { ...baseValues, ...over };
        const layers = substitute(gen.layers, values, gen.defs);
        applyAxisLinks(gen, layers, values);
        return layers;
    };
    const baseLayers = resolveWith({});
    const outAxes = {};
    for (const [name, axis] of Object.entries(axes)) {
        // Nom, description, poids, traductions (i18n)… : recopiés tels quels
        const { patches: _p, targets: _t, ...meta } = axis;
        const out = { ...structuredClone(meta), default: baseValues[name] };
        if (axis.range !== undefined) {
            if (hasMappedRef(gen.layers, name))
                throw new Error(
                    translate(getLocale(), 'validator.rangeNotConvertible', { axis: name })
                );
            const targets = [...(axis.targets ?? [])];
            gen.layers.forEach(layer =>
                findPlainRefs(layer, name, '', path => targets.push({ layer: layer.id, path }))
            );
            out.targets = targets;
        } else {
            out.patches = {};
            for (const v of axisSamples(axis)) {
                const layers = resolveWith({ [name]: v });
                const patch = {};
                layers.forEach((layer, i) => {
                    const d = diffOptions(baseLayers[i], layer);
                    if (Object.keys(d).length) patch[layer.id] = d;
                });
                if (Object.keys(patch).length) out.patches[String(v)] = patch;
            }
        }
        outAxes[name] = out;
    }
    // Le reste (textes, traductions, vitrine…) est recopié : le résultat ne partage rien avec `gen`
    const { defs: _d, ...rest } = gen;
    return { ...structuredClone(rest), axes: outAxes, layers: baseLayers };
}

function findPlainRefs(node, axisName, path, fn) {
    if (!isPlainObject(node)) return;
    for (const [k, v] of Object.entries(node)) {
        const p = path ? `${path}.${k}` : k;
        if (isPlainObject(v) && v.$axis === axisName && !v.map && !v.from) fn(p);
        else findPlainRefs(v, axisName, p, fn);
    }
}

function hasMappedRef(node, axisName) {
    let found = false;
    walkAxisRefs(node, ref => {
        if (ref.$axis === axisName && (ref.map || ref.from)) found = true;
    });
    return found;
}

const TEXTURE_OPTIONS = ['bgTexture', 'texture'];

/**
 * Le générateur peut-il poser des textures ? Vrai si une option bgTexture ou texture est
 * renseignée dans un calque, une table (defs), une variante (patches), ou écrite par un axe
 * continu (targets). Il faut alors appeler `await VisualSeed.initTextures()` avant le rendu.
 */
export function usesTextures(gen) {
    const walk = node =>
        Array.isArray(node)
            ? node.some(walk)
            : isPlainObject(node) &&
              Object.entries(node).some(
                  ([k, v]) => (TEXTURE_OPTIONS.includes(k) && Boolean(v)) || walk(v)
              );
    return (
        walk(gen.layers) ||
        walk(gen.defs) ||
        Object.values(gen.axes ?? {}).some(
            axis =>
                walk(axis.patches) ||
                (axis.targets ?? []).some(t =>
                    TEXTURE_OPTIONS.includes(String(t.path ?? '').split('.')[0])
                )
        )
    );
}

export function renderGenerator(canvas, gen, seed, overrides = {}) {
    const { doc, axes } = resolveGenerator(gen, seed, overrides);
    VisualSeed.render(canvas, seed, doc);
    return axes;
}

/**
 * Image d'un générateur en SVG (chaîne) : la même que renderGenerator, pour une graine et
 * des axes imposés. options : celles de VisualSeed.renderSVG (width, height, title, textures).
 */
export function renderGeneratorSVG(gen, seed, overrides = {}, options = {}) {
    const { doc } = resolveGenerator(gen, seed, overrides);
    return VisualSeed.renderSVG(seed, doc, options);
}

/**
 * Choisit un générateur d'après la graine, « au plus fort score » : chaque générateur reçoit
 * un score qui ne dépend que de la graine et de son identifiant, et le plus fort l'emporte.
 * L'ordre de la liste ne compte pas ; ajouter ou retirer un générateur ne change que les
 * graines qu'il gagne ou qu'il perd.
 * @param {object[]} generators générateurs candidats (seul `id` est lu)
 * @param {string|number} seed graine (null ou undefined → chaîne vide)
 * @param {string|null} [chosenId] générateur choisi : il l'emporte s'il est dans la liste,
 *   sinon (inconnu ou vide) le tirage par la graine s'applique
 * @returns {object|null} le générateur retenu, null si la liste est vide
 */
export function pickGenerator(generators, seed, chosenId = null) {
    if (chosenId) {
        const chosen = generators.find(g => g.id === chosenId);
        if (chosen) return chosen;
    }
    const seedStr = String(seed ?? '');
    let best = null;
    let bestScore = -1;
    for (const gen of generators) {
        const score = createRng(`${seedStr}|generator|${gen.id}`)();
        if (score > bestScore) {
            best = gen;
            bestScore = score;
        }
    }
    return best;
}

// ---------------------------------------------------------------------------
// VALIDATION
// ---------------------------------------------------------------------------

/**
 * Vérifie la cohérence d'un générateur. Retourne une liste de messages (vide = valide),
 * dans la langue de l'interface ou dans `locale`.
 */
export function validateGenerator(gen, { locale = getLocale() } = {}) {
    const issues = [];
    const tr = (key, params) => translate(locale, `validator.${key}`, params);
    const err = (key, params) => issues.push(tr(key, params));
    const known = LOCALES.join(', ');

    // Un générateur reçu d'un tiers peut avoir n'importe quelle forme : la structure, puis les
    // plafonds de coût, sont vérifiés avant de lire le reste et de résoudre le moindre document
    // (axe A4 : `samples: 1e8` ou un axe de 50 000 valeurs occupaient le validateur lui-même).
    for (const [key, params] of structureIssues(gen)) err(key, params);
    if (issues.length) return issues;
    for (const [key, params] of costIssues(gen)) err(key, params);
    if (issues.length) return issues;

    if (!gen.id) err('idMissing');
    else if (RESERVED_IDS.includes(gen.id)) err('idReserved', { id: gen.id });
    if (!gen.title) err('titleMissing');
    if (gen.lang === undefined || gen.lang === '') err('langMissing', { known });
    else if (!LOCALES.includes(gen.lang)) err('langUnknown', { lang: gen.lang, known });
    if (gen.engineVersion !== VisualSeed.ENGINE_VERSION) err('engineVersion');
    // Clés qui changeraient le prototype des objets : ignorées au rendu, refusées ici
    for (const path of unsafeKeyPaths(gen)) err('unsafeKey', { path });
    if (!Array.isArray(gen.layers) || gen.layers.length === 0) {
        err('noLayers');
        return issues;
    }

    const ids = gen.layers.map(l => l.id);
    if (ids.some(id => !id)) err('layerIdMissing');
    if (new Set(ids).size !== ids.length) err('duplicateLayerIds', { ids: ids.join(', ') });
    for (const l of gen.layers) {
        if (l.seedFrom && !ids.includes(l.seedFrom))
            err('unknownSeedFrom', { layer: l.id, from: l.seedFrom });
    }

    // Axes déclarés / référencés. Seuls les axes au domaine bien formé (sampled) sont tirés
    // plus bas : axisSamples planterait sur un axe sans values ni range.
    const axes = gen.axes ?? {};
    const sampled = new Set();
    for (const [name, axis] of Object.entries(axes)) {
        if (!isPlainObject(axis) || (axis.values === undefined && axis.range === undefined)) {
            err('axisNoDomain', { axis: name });
            if (!isPlainObject(axis)) continue;
        }
        if (axis.values !== undefined) {
            const list = Array.isArray(axis.values);
            const weights = list
                ? axis.values.map(() => 1)
                : isPlainObject(axis.values)
                  ? Object.values(axis.values)
                  : [];
            if (weights.length === 0) err('axisNoValues', { axis: name });
            else {
                sampled.add(name);
                if (weights.some(w => typeof w !== 'number' || !(w >= 0) || w === Infinity))
                    err('axisBadWeight', { axis: name });
                else if (!list && weights.every(w => !(w > 0)))
                    err('axisZeroWeights', { axis: name });
            }
            // Une valeur est écrite telle quelle dans le code copié et dans les calques : un
            // objet ou un tableau n'a pas de sens comme valeur d'axe (faille F3)
            if (list && axis.values.some(v => typeof v !== 'string' && typeof v !== 'number'))
                err('axisBadValue', { axis: name });
        }
        if (axis.range !== undefined) {
            const range = isPlainObject(axis.range) ? axis.range : {};
            const numbers = [
                ['min', range.min],
                ['max', range.max],
                ['step', range.step],
                ['samples', axis.samples],
            ];
            const bad = numbers.filter(
                ([field, v]) =>
                    (v !== undefined || field === 'min' || field === 'max') &&
                    !(typeof v === 'number' && Number.isFinite(v))
            );
            for (const [field] of bad) err('axisNotNumber', { axis: name, field });
            if (!bad.length && !(range.max > range.min)) err('axisRange', { axis: name });
            // Avec values et range, values l'emporte (axisSamples, resolveChoice)
            if (!bad.length && range.max > range.min && axis.values === undefined)
                sampled.add(name);
        }
        if (!axis.label) err('axisLabelMissing', { axis: name });
    }
    const refs = new Set();
    substitute(
        gen.layers,
        Object.fromEntries(Object.keys(axes).map(k => [k, undefined])),
        gen.defs,
        refs
    );
    for (const r of refs) if (!hasOwnKey(axes, r)) err('axisUndeclared', { axis: r });
    for (const [name, axis] of Object.entries(axes)) {
        if (!isPlainObject(axis)) continue;
        const linked =
            Object.keys(axis.patches ?? {}).length > 0 || (axis.targets ?? []).length > 0;
        if (!refs.has(name) && !linked) err('axisUnused', { axis: name });
        for (const [v, patch] of Object.entries(axis.patches ?? {})) {
            if (
                axis.values !== undefined &&
                !(sampled.has(name) && axisSamples(axis).map(String).includes(v))
            )
                err('patchUnknownValue', { axis: name, value: v });
            for (const layerId of Object.keys(patch))
                if (!ids.includes(layerId))
                    err('patchUnknownLayer', { axis: name, value: v, layer: layerId });
        }
        for (const t of axis.targets ?? []) {
            if (!ids.includes(t.layer)) err('targetUnknownLayer', { axis: name, layer: t.layer });
            if (!t.path) err('targetNoPath', { axis: name });
            else if (String(t.path).split('.').some(isUnsafeKey))
                err('targetUnsafePath', { axis: name, path: t.path });
        }
    }

    // Traductions d'auteur : langue, champs et valeurs doivent exister
    checkTranslations(gen, tr, (where, key, params) =>
        where ? err('where', { where, message: tr(key, params) }) : err(key, params)
    );

    // Chaque valeur de chaque axe doit être couverte par les "map" / "from" qui le référencent
    const missing = new Set();
    walkAxisRefs(gen.layers, ref => {
        if (!sampled.has(ref.$axis) || ref.default !== undefined) return;
        const table = ref.from ? ownValue(gen.defs, ref.from) : undefined;
        if (ref.from && !table) {
            missing.add(tr('defsMissing', { table: ref.from }));
            return;
        }
        for (const v of axisSamples(axes[ref.$axis])) {
            if (ref.map && !hasOwnKey(ref.map, String(v)))
                missing.add(tr('mapMissingValue', { axis: ref.$axis, value: v }));
            if (ref.from) {
                const entry = ownValue(table, String(v));
                if (entry === undefined)
                    missing.add(
                        tr('defsMissingValue', { axis: ref.$axis, value: v, table: ref.from })
                    );
                else if (ref.field && ownValue(entry, ref.field) === undefined)
                    missing.add(
                        tr('defsMissingField', { table: ref.from, value: v, field: ref.field })
                    );
            }
        }
    });
    missing.forEach(msg => issues.push(msg));

    // Documents concrets : chaque valeur de chaque axe, et chaque vitrine
    const docs = [];
    for (const name of sampled) {
        for (const v of axisSamples(axes[name]))
            docs.push([`${name}=${v}`, resolveGenerator(gen, 'validation', { [name]: v }).doc]);
    }
    for (const [i, s] of (gen.showcase ?? []).entries()) {
        const n = i + 1;
        for (const [name, v] of Object.entries(s.axes ?? {})) {
            const axis = ownValue(axes, name);
            if (!isPlainObject(axis)) err('showcaseUnknownAxis', { n, axis: name });
            else if (!sampled.has(name)) continue;
            else if (axis.values !== undefined) {
                if (!axisSamples(axis).includes(v))
                    err('showcaseOutOfDomain', { n, value: v, axis: name });
            } else if (!(typeof v === 'number' && v >= axis.range.min && v <= axis.range.max)) {
                // Valeur imposée à un axe continu : un nombre de la plage (faille F3)
                err('showcaseOutOfRange', {
                    n,
                    axis: name,
                    min: axis.range.min,
                    max: axis.range.max,
                });
            }
        }
        docs.push([tr('showcase', { n }), resolveGenerator(gen, s.seed, s.axes).doc]);
    }
    // Document de base (axes tirés par une graine fixe) : le seul contrôlé pour un générateur
    // sans axe ni vitrine. En dernier, pour qu'un message déjà relevé garde son contexte.
    docs.push([tr('baseDoc'), resolveGenerator(gen, 'validation').doc]);
    const seen = new Set();
    for (const [where, doc] of docs) {
        for (const message of checkDoc(doc, tr)) {
            if (!seen.has(message)) {
                seen.add(message);
                err('where', { where, message });
            }
        }
    }
    return issues;
}

/**
 * Blocs i18n orphelins ou mal formés : langue inconnue, bloc dans la langue même du
 * générateur, champ inconnu, valeur traduite qui n'existe pas, texte vide, traduction
 * d'un texte d'origine vide ou absent. `at(where, key, params)` enregistre un problème.
 */
function checkTranslations(gen, tr, at) {
    const known = LOCALES.join(', ');
    const check = (owner, kind, where, values = []) => {
        if (!isPlainObject(owner) || owner.i18n === undefined) return;
        if (!isPlainObject(owner.i18n))
            return at(where, 'i18nNotObject', { locale: translationLocales(gen)[0] });
        const fields = TRANSLATABLE_FIELDS[kind];
        for (const [locale, block] of Object.entries(owner.i18n)) {
            if (!LOCALES.includes(locale)) {
                at(where, 'i18nUnknownLocale', { locale, known });
                continue;
            }
            if (locale === gen.lang) {
                at(where, 'i18nSameLocale', { locale });
                continue;
            }
            if (!isPlainObject(block)) {
                at(where, 'i18nBlockNotObject', { path: locale });
                continue;
            }
            for (const [field, text] of Object.entries(block)) {
                if (!fields.includes(field))
                    at(where, 'i18nUnknownField', { locale, field, fields: fields.join(', ') });
                else if (field !== 'values') {
                    if (!isText(text)) at(where, 'i18nNotText', { locale, field });
                    else if (!isText(owner[field])) at(where, 'i18nNoOriginal', { locale, field });
                } else if (!isPlainObject(text)) {
                    at(where, 'i18nBlockNotObject', { path: `${locale}.values` });
                } else {
                    for (const [value, name] of Object.entries(text)) {
                        if (!values.includes(value))
                            at(where, 'i18nUnknownValue', { locale, value });
                        else if (!isText(name))
                            at(where, 'i18nNotText', { locale, field: `values.${value}` });
                    }
                }
            }
        }
    };
    check(gen, 'generator', null);
    for (const [name, axis] of Object.entries(gen.axes ?? {})) {
        const listed = Array.isArray(axis?.values) || isPlainObject(axis?.values);
        const values = listed ? axisSamples(axis).map(String) : [];
        check(axis, 'axis', tr('axisWhere', { axis: name }), values);
    }
    (gen.showcase ?? []).forEach((s, i) => check(s, 'showcase', tr('showcase', { n: i + 1 })));
}

function walkAxisRefs(node, fn) {
    if (Array.isArray(node)) return node.forEach(n => walkAxisRefs(n, fn));
    if (!isPlainObject(node)) return;
    if ('$axis' in node) return fn(node);
    Object.values(node).forEach(v => walkAxisRefs(v, fn));
}

/** Noms inconnus dans un document résolu (formes, dispositions, fusions, palettes, ancres). */
function checkDoc(doc, tr) {
    const issues = [];
    const add = (key, params) => issues.push(tr(key, params));
    const keysOf = v =>
        typeof v === 'string' ? [v] : isPlainObject(v) ? Object.keys(v) : Array.isArray(v) ? v : [];
    const shapes = maxShapesOf(doc.layers);
    if (shapes > LIMITS.shapes) add('shapesMax', { count: shapes, max: LIMITS.shapes });
    doc.layers.forEach(layer => {
        if (!isPlainObject(layer)) return;
        checkCostOptions(layer, (key, params) =>
            add('where', {
                where: tr('layerWhere', { layer: layer.id ?? '?' }),
                message: tr(key, params),
            })
        );
        for (const s of Object.keys(layer.shapes ?? {})) {
            if (!VisualSeed.SHAPE_TYPES.includes(s)) add('unknownShape', { name: s });
        }
        for (const m of keysOf(layer.layoutModes)) {
            if (!VisualSeed.LAYOUT_MODES.includes(m)) add('unknownLayout', { name: m });
        }
        for (const b of keysOf(layer.compositeOperation)) {
            if (!VisualSeed.BLEND_MODES.includes(b)) add('unknownBlend', { name: b });
        }
        for (const r of keysOf(layer.rotationMode)) {
            if (!VisualSeed.ROTATION_MODES.includes(r))
                add('unknownRotation', { name: r, known: VisualSeed.ROTATION_MODES.join(', ') });
        }
        // Object.hasOwn : « constructor » ou « toString » ne sont ni des palettes ni des ancres
        if (
            typeof layer.palette === 'string' &&
            !Object.hasOwn(VisualSeed.PALETTES, layer.palette)
        ) {
            add('unknownPalette', { name: layer.palette });
        }
        // Ancre : un nom, ou un choix entre des noms ({ x, y } est un point, sans nom)
        const origin = layer.layoutTransform?.origin;
        const isPoint = isPlainObject(origin) && ('x' in origin || 'y' in origin);
        for (const name of isPoint ? [] : keysOf(origin)) {
            if (typeof name === 'string' && !Object.hasOwn(VisualSeed.ORIGIN_ANCHORS, name))
                add('unknownAnchor', { name });
        }
        checkStrokeOptions(layer, (key, params) =>
            add('where', {
                where: tr('layerWhere', { layer: layer.id ?? '?' }),
                message: tr(key, params),
            })
        );
    });
    return issues;
}

/** Valeurs qu'une option peut prendre : valeur fixe, liste, liste pondérée, pondération, plage. */
function choicesOf(v) {
    if (Array.isArray(v))
        return v.map(x => (isPlainObject(x) && x.weight !== undefined ? (x.value ?? x.val) : x));
    if (isRange(v)) return [v.min, v.max];
    if (isPlainObject(v)) {
        const keys = Object.keys(v);
        if (keys.length > 0 && keys.every(k => typeof v[k] === 'number'))
            return keys.map(k => (k.trim() !== '' && !Number.isNaN(Number(k)) ? Number(k) : k));
    }
    return [v];
}

const isDashPattern = v => Array.isArray(v) && v.every(n => typeof n === 'number');

/**
 * Formes qu'un document peut demander au plus (plafond LIMITS.shapes) : densité la plus forte
 * de chaque calque (densité × 5, ramenée à LIMITS.density), tous calques supposés présents.
 * Une densité qui n'est pas un nombre fini compte pour le défaut, 5, comme dans le moteur.
 */
export function maxShapesOf(layers) {
    if (!Array.isArray(layers)) return 0;
    let total = 0;
    for (const layer of layers.slice(0, LIMITS.layers)) {
        if (!isPlainObject(layer)) continue;
        const densities = choicesOf(layer.density ?? 5).filter(
            c => typeof c === 'number' && Number.isFinite(c)
        );
        const density = densities.length ? Math.max(...densities) : 5;
        total += Math.max(0, Math.round(Math.min(density, LIMITS.density) * 5));
    }
    return total;
}

/**
 * Plafonds de coût d'un calque (engine/limits.js) : densité, fréquence du bruit d'un champ de
 * taille, longueur d'un motif de pointillés, nombre d'arrêts d'un dégradé. Le moteur s'en
 * tient au plafond ; le validateur le signale. `add(clé, paramètres)` enregistre un problème.
 */
function checkCostOptions(layer, add) {
    const over = (option, value, max) => add('costMax', { option, value, max });
    if (layer.density !== undefined && layer.density !== null) {
        for (const c of choicesOf(layer.density)) {
            if (typeof c !== 'number' || !Number.isFinite(c))
                add('notNumber', { option: 'density', value: JSON.stringify(c) ?? String(c) });
            else if (c > LIMITS.density) over('density', c, LIMITS.density);
        }
    }
    for (const field of choicesOf(layer.sizeField ?? null)) {
        if (!isPlainObject(field)) continue;
        for (const c of choicesOf(field.scale ?? null))
            if (typeof c === 'number' && c > LIMITS.noiseScale)
                over('sizeField.scale', c, LIMITS.noiseScale);
    }
    if (Array.isArray(layer.lineDash)) {
        const patterns = isDashPattern(layer.lineDash)
            ? [layer.lineDash]
            : choicesOf(layer.lineDash);
        for (const p of patterns)
            if (Array.isArray(p) && p.length > LIMITS.lineDash)
                add('costMaxCount', { option: 'lineDash', count: p.length, max: LIMITS.lineDash });
    }
    for (const g of choicesOf(layer.layerGradient ?? null))
        if (isPlainObject(g) && Array.isArray(g.stops) && g.stops.length > LIMITS.gradientStops)
            add('costMaxCount', {
                option: 'layerGradient.stops',
                count: g.stops.length,
                max: LIMITS.gradientStops,
            });
}

/**
 * Options de trait, de contour, d'ombre, de dégradé et de grille : valeurs mal formées.
 * `add(clé, paramètres)` enregistre un problème.
 */
function checkStrokeOptions(layer, add) {
    const show = v => JSON.stringify(v) ?? String(v);
    const checkNumber = (option, v, min = -Infinity, max = Infinity) => {
        if (v === undefined || v === null) return;
        for (const c of choicesOf(v)) {
            if (typeof c !== 'number' || !Number.isFinite(c))
                add('notNumber', { option, value: show(c) });
            else if (max < Infinity && (c < min || c > max))
                add('numberRange', { option, value: c, min, max });
            else if (c < min) add('numberMin', { option, value: c, min });
        }
    };
    const checkColor = (option, v, extra = []) => {
        if (v === undefined || v === null) return;
        const roles = [...VisualSeed.COLOR_ROLES, ...extra];
        for (const c of choicesOf(v)) {
            if (typeof c !== 'string' || (!roles.includes(c) && !VisualSeed.parseColor(c)))
                add('badColor', { option, value: show(c), roles: roles.join(', ') });
        }
    };

    if (layer.lineDash !== undefined && layer.lineDash !== null) {
        const patterns = isDashPattern(layer.lineDash)
            ? [layer.lineDash]
            : choicesOf(layer.lineDash);
        for (const p of patterns) {
            const ok =
                isDashPattern(p) &&
                (p.length === 0 ||
                    (p.every(n => Number.isFinite(n) && n >= 0) && p.some(n => n > 0)));
            if (!ok) add('badDash', { value: show(p) });
        }
    }
    if (layer.lineCap !== undefined && layer.lineCap !== null) {
        for (const c of choicesOf(layer.lineCap))
            if (!VisualSeed.LINE_CAPS.includes(c))
                add('unknownLineCap', { name: c, known: VisualSeed.LINE_CAPS.join(', ') });
    }
    checkColor('outlineColor', layer.outlineColor);
    checkNumber('outlineShade', layer.outlineShade, -1, 1);
    checkNumber('gridJitter', layer.gridJitter, 0, 1);
    checkNumber('shadowBlur', layer.shadowBlur, 0);
    checkColor('shadowColor', layer.shadowColor, ['fill']);
    if (layer.outlineShadow !== undefined && layer.outlineShadow !== null) {
        for (const c of choicesOf(layer.outlineShadow))
            if (typeof c !== 'boolean')
                add('notBoolean', { option: 'outlineShadow', value: show(c) });
    }
    const offset = layer.shadowOffset;
    if (isPlainObject(offset) && ('x' in offset || 'y' in offset)) {
        checkNumber('shadowOffset.x', offset.x);
        checkNumber('shadowOffset.y', offset.y);
    } else if (offset !== undefined && offset !== null) {
        for (const c of choicesOf(offset))
            if (typeof c !== 'number' || !Number.isFinite(c)) add('badOffset', { value: show(c) });
    }

    if (layer.layerGradient === undefined || layer.layerGradient === null) return;
    for (const g of choicesOf(layer.layerGradient)) {
        if (!isPlainObject(g)) {
            add('gradientNotObject');
            continue;
        }
        for (const type of choicesOf(g.type ?? 'linear'))
            if (!VisualSeed.GRADIENT_TYPES.includes(type))
                add('gradientType', { name: type, known: VisualSeed.GRADIENT_TYPES.join(', ') });
        checkNumber('layerGradient.angle', g.angle);
        checkNumber('layerGradient.radius', g.radius, 0);
        if (isPlainObject(g.center) && ('x' in g.center || 'y' in g.center)) {
            checkNumber('layerGradient.center.x', g.center.x);
            checkNumber('layerGradient.center.y', g.center.y);
        } else if (g.center !== undefined && g.center !== 'origin') {
            add('gradientCenter', { value: show(g.center) });
        }
        if (!Array.isArray(g.stops) || g.stops.length === 0) {
            add('gradientStops');
            continue;
        }
        g.stops.forEach((stop, i) => {
            if (!isPlainObject(stop)) return add('gradientStopNotObject', { n: i });
            const at = `layerGradient.stops[${i}]`;
            checkNumber(`${at}.at`, stop.at, 0, 1);
            checkColor(`${at}.color`, stop.color);
            checkNumber(`${at}.opacity`, stop.opacity, 0, 1);
        });
    }
}
