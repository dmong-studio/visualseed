/**
 * lab-strokes.js — Section « Traits et contours » du Labo, « Grille flottante » de la section
 * « Disposition » et « Variation » des cartes de formes.
 *
 * Options : lineWidth, lineDash, lineCap, outlineColor, outlineShade, shadowColor, shadowOffset,
 * shadowBlur, outlineShadow, layerFill, gridJitter, et jitter dans chaque forme. layerGradient est seulement
 * résumé (il se règle dans le JSON).
 *
 * Règles (décisions de l'auteur du 18 et du 19 novembre 2026) :
 * - un champ vide, ou l'entrée « par défaut » d'un menu, n'écrit rien : l'option est absente
 *   du calque (effacer un champ la retire, par _mergeEdits de lab.js) ;
 * - une valeur que le champ ne sait pas montrer (plage { min, max }, liste, choix pondéré,
 *   décalage { x, y }) est affichée de façon approchée, avec la mention « Valeur variable » :
 *   le champ rend la valeur approchée tant qu'on n'y touche pas, et _mergeEdits garde alors
 *   la valeur du calque ;
 * - une saisie illisible est signalée sous le champ quand on le quitte ; le calque garde la
 *   dernière valeur lisible du champ (lastValid) tant que la saisie reste fausse.
 */

import { t, getLocale } from './i18n.js';
import { setFieldError } from './lab-dialog.js';
import { LIMITS } from './engine/limits.js';

/** Formes qui ignorent jitter : pas de champ « Variation ». */
export const NO_JITTER_SHAPES = ['curves', 'blob', 'fractalTree', 'spiralArc', 'orbitSystem'];
/** Dispositions en grille : « Grille flottante » ne vaut que pour elles. */
export const GRID_LAYOUTS = ['orthogonal-grid', 'loose-grid', 'staggered-grid', 'hex-grid'];
const ROLES = ['background', 'accent', 'foreground', 'base'];

/** Champs numériques suivis d'un curseur (<id>-range), avec la valeur par défaut du moteur. */
const NUMBERS = [
    { key: 'lineWidth', id: 'p-line-width', def: 1, ok: v => v > 0, error: 'lineWidthError' },
    {
        key: 'outlineShade',
        id: 'p-outline-shade',
        def: 0,
        ok: v => v >= -1 && v <= 1,
        error: 'outlineShadeError',
    },
    {
        key: 'shadowOffset',
        id: 'p-shadow-offset',
        def: 5,
        ok: () => true,
        error: 'shadowOffsetError',
    },
    { key: 'shadowBlur', id: 'p-shadow-blur', def: 15, ok: v => v >= 0, error: 'shadowBlurError' },
    {
        key: 'gridJitter',
        id: 'p-grid-jitter',
        def: 0,
        ok: v => v >= 0 && v <= 1,
        error: 'gridJitterError',
    },
];
/** Menus de couleur : entrée vide = option absente, « custom » = sélecteur et code. */
const COLORS = [
    { key: 'outlineColor', id: 'p-outline-color', values: ROLES },
    { key: 'shadowColor', id: 'p-shadow-color', values: ['fill'] },
    { key: 'layerFill', id: 'p-layer-fill', values: ROLES },
];
const CAPS = ['round', 'square'];

/** Contrôle de « Variation (0 à 1) » d'une carte de forme. */
export const JITTER_CHECK = v => v >= 0 && v <= 1;

const $ = id => document.getElementById(id);
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPattern = v => Array.isArray(v) && v.every(n => typeof n === 'number');

/** Dernière valeur lisible de chaque champ (id → valeur, undefined = option absente). */
const lastValid = new Map();

// ---------------------------------------------------------------------------
// Valeurs variables : valeur approchée affichée
// ---------------------------------------------------------------------------

/** Nombre approché d'une valeur variable : milieu d'une plage, premier élément d'une liste ou d'un choix. */
function approxNumber(raw) {
    if (typeof raw === 'number') return raw;
    if (Array.isArray(raw)) return approxNumber(raw[0]);
    if (isPlainObject(raw)) {
        if (typeof raw.min === 'number' && typeof raw.max === 'number')
            return Math.round(((raw.min + raw.max) / 2) * 100) / 100;
        if ('x' in raw) return approxNumber(raw.x); // décalage { x, y }
        const first = parseFloat(Object.keys(raw)[0]);
        return Number.isFinite(first) ? first : undefined;
    }
    return undefined;
}

/** Premier élément d'une liste ou d'un choix pondéré (texte). */
function approxText(raw) {
    if (typeof raw === 'string') return raw;
    if (Array.isArray(raw)) return approxText(raw[0]);
    if (isPlainObject(raw)) return Object.keys(raw)[0];
    return undefined;
}

/** La valeur du calque est-elle de celles que le champ ne montre qu'à peu près ? */
function isVariable(key, value) {
    if (value === undefined || value === null) return false;
    if (key === 'lineDash') return !isPattern(value);
    if (key === 'outlineShadow') return typeof value !== 'boolean';
    if (['lineCap', 'outlineColor', 'shadowColor', 'layerFill'].includes(key))
        return typeof value !== 'string';
    return typeof value !== 'number';
}

/** Mention reliée au champ (aria-describedby) quand elle est affichée. */
function setNote(input, note, show) {
    if (!input || !note) return;
    note.hidden = !show;
    const ids = (input.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter(id => id && id !== note.id);
    if (show) ids.push(note.id);
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
}

// ---------------------------------------------------------------------------
// Lecture des champs
// ---------------------------------------------------------------------------

/**
 * Valeur d'un champ numérique : undefined s'il est vide, la dernière valeur lisible si la
 * saisie est fausse (« 1,5,2 », « abc », hors des bornes).
 */
export function readNumber(el, ok = () => true) {
    if (!el) return undefined;
    const v = parseFloat(el.value);
    if (el.validity?.badInput || (el.value !== '' && !(Number.isFinite(v) && ok(v))))
        return lastValid.get(el.id);
    const value = el.value === '' ? undefined : v;
    lastValid.set(el.id, value);
    return value;
}

/** Pointillés : « [8, 4] » (crochets facultatifs), des nombres positifs ; null si illisible. */
function parseDash(text, { capped = true } = {}) {
    const src = text.trim().startsWith('[') ? text : `[${text}]`;
    try {
        const v = JSON.parse(src);
        if (!isPattern(v) || !v.every(n => n >= 0 && Number.isFinite(n))) return null;
        // Plafond de coût (engine/limits.js) : refusé sous le champ plutôt que coupé en silence
        return capped && v.length > LIMITS.lineDash ? null : v;
    } catch {
        return null;
    }
}

function readDash() {
    const el = $('p-line-dash');
    if (!el) return undefined;
    if (!el.value.trim()) {
        lastValid.set(el.id, undefined);
        return undefined;
    }
    const v = parseDash(el.value);
    if (v === null) return lastValid.get(el.id);
    lastValid.set(el.id, v);
    return v;
}

/** Couleur saisie : couleur CSS (#rrggbb, #rrggbbaa, rgb(), hsl()…) ou rôle de palette. */
function isColor(text, key) {
    if (ROLES.includes(text) || (key === 'shadowColor' && text === 'fill')) return true;
    return typeof CSS !== 'undefined' && CSS.supports('color', text);
}

function readColor({ key, id }) {
    const menu = $(id);
    if (!menu || !menu.value) return undefined;
    if (menu.value !== 'custom') return menu.value;
    const text = $(`${id}-text`);
    const value = text.value.trim();
    if (!value) {
        lastValid.set(text.id, undefined);
        return undefined;
    }
    if (!isColor(value, key)) return lastValid.get(text.id);
    lastValid.set(text.id, value);
    return value;
}

/** Ajoute aux options lues dans l'interface celles de « Traits et contours » et la grille flottante. */
export function readStrokes(options) {
    for (const f of NUMBERS) {
        const v = readNumber($(f.id), f.ok);
        if (v !== undefined) options[f.key] = v;
    }
    const dash = readDash();
    if (dash !== undefined) options.lineDash = dash;
    const cap = $('p-line-cap')?.value;
    if (cap) options.lineCap = cap;
    // Case cochée : outlineShadow: false ; décochée : rien (true écrit dans le JSON reste tel quel)
    if ($('p-outline-shadow')?.checked) options.outlineShadow = false;
    for (const c of COLORS) {
        const v = readColor(c);
        if (v !== undefined) options[c.key] = v;
    }
    return options;
}

// ---------------------------------------------------------------------------
// Affichage d'un calque
// ---------------------------------------------------------------------------

/** Montre une valeur numérique (approchée si elle est variable) ; '' quand l'option est absente. */
export function showNumber(el, raw) {
    if (!el) return;
    const shown = raw === undefined || raw === null ? undefined : approxNumber(raw);
    el.value = shown === undefined ? '' : String(shown);
    lastValid.set(el.id, shown);
    setFieldError(el, $(`${el.id}-error`), '');
}

function syncRange(id) {
    const field = $(id),
        range = $(`${id}-range`);
    if (!field || !range) return;
    const f = NUMBERS.find(n => n.id === id);
    const v = parseFloat(field.value);
    const empty = field.value === '' || !Number.isFinite(v);
    range.value = String(empty ? defaultOf(f) : v);
    range.closest('.slider-pair')?.classList.toggle('unset', empty);
}

function defaultOf(f) {
    if (f?.key === 'gridJitter' && $('p-layout')?.value === 'loose-grid') return 0.5;
    return f?.def ?? 0;
}

function showColor({ id, values }, raw) {
    const menu = $(id),
        text = $(`${id}-text`),
        picker = $(`${id}-picker`);
    if (!menu) return;
    const v = raw === undefined || raw === null ? undefined : approxText(raw);
    let choice = '',
        custom = '';
    if (v !== undefined) {
        if (values.includes(v)) choice = v;
        else {
            choice = 'custom';
            custom = v;
        }
    }
    menu.value = choice;
    text.value = custom;
    lastValid.set(text.id, custom || undefined);
    if (/^#[0-9a-f]{6}$/i.test(custom)) picker.value = custom;
    $(`${id}-custom`).hidden = choice !== 'custom';
    setFieldError(text, $(`${text.id}-error`), '');
}

/** Reflète les options d'un calque dans les champs (sans rien écrire dans le calque). */
export function setStrokes(o) {
    for (const f of NUMBERS) {
        showNumber($(f.id), o[f.key]);
        syncRange(f.id);
    }
    const dash = $('p-line-dash');
    if (dash) {
        const raw = o.lineDash;
        const pattern = isPattern(raw)
            ? raw
            : isVariable('lineDash', raw)
              ? firstPattern(raw)
              : null;
        dash.value = pattern ? `[${pattern.join(', ')}]` : '';
        lastValid.set(dash.id, pattern ?? undefined);
        setFieldError(dash, $('p-line-dash-error'), '');
    }
    const cap = $('p-line-cap');
    if (cap) {
        const v = o.lineCap == null ? undefined : approxText(o.lineCap);
        cap.value = CAPS.includes(v) ? v : ''; // « butt » écrit dans le JSON : « Plat », gardé tel quel
    }
    const solid = $('p-outline-shadow');
    if (solid) {
        // Valeur variable ([true, false]) : la première valeur
        const raw = o.outlineShadow;
        solid.checked = (Array.isArray(raw) ? raw[0] : raw) === false;
    }
    for (const c of COLORS) showColor(c, o[c.key]);
    updateGridJitterState();
}

function firstPattern(raw) {
    if (Array.isArray(raw)) return raw.find(isPattern) ?? null;
    if (isPlainObject(raw)) {
        try {
            const v = JSON.parse(Object.keys(raw)[0]);
            return isPattern(v) ? v : null;
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * Mentions « Valeur variable » et résumé du dégradé, d'après le calque enregistré : la mention
 * disparaît dès que le champ a écrit une valeur ordinaire.
 */
export function refreshStrokeNotes(layer = {}) {
    for (const f of NUMBERS)
        setNote($(f.id), $(`${f.id}-variable`), isVariable(f.key, layer[f.key]));
    setNote($('p-line-dash'), $('p-line-dash-variable'), isVariable('lineDash', layer.lineDash));
    setNote($('p-line-cap'), $('p-line-cap-variable'), isVariable('lineCap', layer.lineCap));
    setNote(
        $('p-outline-shadow'),
        $('p-outline-shadow-variable'),
        isVariable('outlineShadow', layer.outlineShadow)
    );
    for (const c of COLORS)
        setNote($(c.id), $(`${c.id}-variable`), isVariable(c.key, layer[c.key]));

    const summary = $('p-gradient-summary');
    if (summary) {
        const g = layer.layerGradient;
        summary.hidden = g === undefined || g === null;
        if (isPlainObject(g)) {
            const type = g.type ?? 'linear';
            summary.textContent = t('lab.strokes.gradient', {
                type: t(`lab.strokes.gradientTypes.${type}`, {}, type),
                count: Array.isArray(g.stops) ? g.stops.length : 0,
            });
        } else if (!summary.hidden) {
            summary.textContent = t('lab.strokes.gradientOther');
        }
    }
}

/** Mention « Valeur variable » de la variation d'une forme. */
export function refreshJitterNote(shapeId, value) {
    const el = $(`sh-${shapeId}-jitter`);
    setNote(el, $(`sh-${shapeId}-jitter-variable`), isVariable('jitter', value));
}

/** « Grille flottante » grisée hors des grilles ; défaut affiché selon la grille (souple : 0,5). */
export function updateGridJitterState() {
    const field = $('p-grid-jitter'),
        range = $('p-grid-jitter-range');
    if (!field || !range) return;
    const layout = $('p-layout')?.value;
    const grid = GRID_LAYOUTS.includes(layout);
    field.disabled = !grid;
    range.disabled = !grid;
    field.placeholder = (layout === 'loose-grid' ? 0.5 : 0).toLocaleString(getLocale());
    syncRange('p-grid-jitter');
}

// ---------------------------------------------------------------------------
// Saisie : curseur ↔ champ, sélecteur ↔ code, erreurs sous le champ
// ---------------------------------------------------------------------------

/** Message d'erreur d'un champ dont la saisie est illisible, ou '' si elle est lisible. */
function fieldError(el) {
    const f = NUMBERS.find(n => n.id === el.id);
    if (f || el.dataset.shapeParam?.endsWith('-jitter')) {
        const ok = f ? f.ok : JITTER_CHECK;
        const v = parseFloat(el.value);
        const bad = el.validity?.badInput || (el.value !== '' && !(Number.isFinite(v) && ok(v)));
        return bad ? t(`lab.strokes.${f ? f.error : 'jitterError'}`) : '';
    }
    if (el.id === 'p-line-dash') {
        if (!el.value.trim() || parseDash(el.value) !== null) return '';
        return parseDash(el.value, { capped: false })
            ? t('lab.strokes.lineDashTooLong', { max: LIMITS.lineDash })
            : t('lab.strokes.lineDashError');
    }
    const color = COLORS.find(c => `${c.id}-text` === el.id);
    if (color) {
        const v = el.value.trim();
        return v && !isColor(v, color.key) ? t('lab.strokes.colorError') : '';
    }
    return null; // pas un champ de cette section
}

/**
 * À chaque saisie (`input`) ou validation (`change`) d'un champ : curseur et champ suivis l'un
 * de l'autre, code et sélecteur de couleur, menu « Couleur choisie », erreurs. Une erreur
 * s'affiche quand on quitte le champ (change) et s'efface dès que la saisie est lisible.
 */
export function syncStrokes(e) {
    const el = e.target;
    if (!el?.id) return;

    // Curseur → champ
    if (el.id.endsWith('-range') && NUMBERS.some(n => `${n.id}-range` === el.id)) {
        const field = $(el.id.slice(0, -'-range'.length));
        field.value = el.value;
        el.closest('.slider-pair')?.classList.remove('unset');
        setFieldError(field, $(`${field.id}-error`), '');
        return;
    }
    if (NUMBERS.some(n => n.id === el.id)) syncRange(el.id);

    // Menu de couleur : « Couleur choisie » montre le sélecteur et le code, prérempli
    const menu = COLORS.find(c => c.id === el.id);
    if (menu) {
        const custom = el.value === 'custom';
        $(`${menu.id}-custom`).hidden = !custom;
        const text = $(`${menu.id}-text`);
        if (custom && !text.value.trim()) text.value = $(`${menu.id}-picker`).value;
        if (!custom) setFieldError(text, $(`${text.id}-error`), '');
        return;
    }
    const picker = COLORS.find(c => `${c.id}-picker` === el.id);
    if (picker) {
        const text = $(`${picker.id}-text`);
        text.value = el.value;
        setFieldError(text, $(`${text.id}-error`), '');
        return;
    }
    const code = COLORS.find(c => `${c.id}-text` === el.id);
    if (code && /^#[0-9a-f]{6}$/i.test(el.value.trim()))
        $(`${code.id}-picker`).value = el.value.trim();

    if (el.id === 'p-layout') updateGridJitterState();

    const message = fieldError(el);
    if (message === null) return;
    const box = $(`${el.id}-error`);
    if (!message) setFieldError(el, box, '');
    else if (e.type === 'change') setFieldError(el, box, message);
}
