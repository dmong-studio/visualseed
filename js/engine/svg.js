/**
 * engine/svg.js — rendu SVG.
 *
 * Le moteur dessine exactement comme pour un PNG (mêmes appels, même ordre), mais dans un
 * faux canvas dont le contexte 2D écrit du SVG au lieu de peindre des pixels. Pendant le
 * rendu, env.createCanvas fournit ces faux canvas : chaque calque, dessiné hors écran puis
 * posé par drawImage, devient un groupe <g> (opacité, mode de fusion). Le moteur ne change
 * pas : les images PNG restent identiques et le SVG a les mêmes formes.
 *
 * Correspondances :
 *   tracés                   → <circle>, <rect>, <line>, <polyline>, <polygon>, sinon <path>
 *                              (coordonnées finales, translate et rotate déjà appliqués ;
 *                              un rectangle tourné garde transform="rotate(…)")
 *   fill, puis stroke        → un seul élément (fill puis stroke, comme le canvas)
 *   globalAlpha, couleurs    → fill-opacity, stroke-opacity ; couleurs en #rrggbb
 *   setLineDash, lineCap     → stroke-dasharray, stroke-linecap
 *   dégradés                 → <linearGradient>, <radialGradient> dans <defs>
 *   textures (motifs)        → <pattern> contenant le motif en PNG (encodé par png.js), un
 *                              motif dérivé par transformation (patternTransform)
 *   ombres et lueurs         → filtre en primitives SVG 1.1 (flou de l'alpha, décalage,
 *                              couleur), lu aussi par Inkscape
 *   calque                   → <g> isolé, opacity, mix-blend-mode ; calque Inkscape nommé
 *   lighter (additif)        → classe vs-lighter : screen, puis plus-lighter là où il est lu
 *   source-atop              → masque : une copie blanche de ce qui est déjà posé
 *   destination-over         → élément placé avant ce qui est déjà posé
 *
 * Pas reproduits (relevés dans `missing`) : les autres modes de composition (source-in…),
 * les images autres que les calques et les motifs, l'effacement partiel, l'ombre d'un calque.
 */

import { env } from './env.js';
import { parseColor } from './v2.js';
import { pngDataURI } from './png.js';

const TAU = Math.PI * 2;
const EPS = 1e-9;

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';

// Les définitions (<defs>) et les renvois vers elles portent ce caractère à la place du
// préfixe de leurs identifiants, tiré du contenu une fois tout écrit (voir svgMarkup).
// escapeXml le retire de tout texte venu de l'extérieur : il ne peut pas y figurer.
const PREFIX = '\u0001';
const ref = n => `url(#${PREFIX}${n})`;

// Mode additif : screen pour les logiciels qui ne lisent pas plus-lighter (Inkscape,
// VectorCraft), plus-lighter (exact) pour ceux qui le lisent (navigateurs)
const LIGHTER_CLASS = 'vs-lighter';
const LIGHTER_STYLE = `.${LIGHTER_CLASS}{mix-blend-mode:screen}@supports (mix-blend-mode:plus-lighter){.${LIGHTER_CLASS}{mix-blend-mode:plus-lighter}}`;

// Modes du canvas qui existent tels quels en CSS (mix-blend-mode)
const BLEND_MODES = new Set([
    'multiply',
    'screen',
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
    'exclusion',
    'hue',
    'saturation',
    'color',
    'luminosity',
]);
// Opérations de composition acceptées par le canvas (les autres valeurs sont ignorées)
const COMPOSITE_OPS = new Set([
    ...BLEND_MODES,
    'source-over',
    'source-in',
    'source-out',
    'source-atop',
    'destination-over',
    'destination-in',
    'destination-out',
    'destination-atop',
    'lighter',
    'copy',
    'xor',
]);

// ---------------------------------------------------------------------------
// NOMBRES, COULEURS, TEXTE
// ---------------------------------------------------------------------------

/** Nombre arrondi à 2 décimales, sans zéro inutile ni « -0 ». */
export function num(v) {
    const r = Math.round(v * 100) / 100;
    return Object.is(r, -0) ? '0' : String(r);
}

/** Opacité arrondie à 3 décimales. */
const opacityText = v => String(Math.round(v * 1000) / 1000);

const hex2 = v => Math.round(v).toString(16).padStart(2, '0');

/**
 * Couleur CSS → { value: '#rrggbb', alpha } (alpha de 0 à 1), ou null si elle n'est pas
 * reconnue. Un nom de couleur CSS (« white ») est gardé tel quel, opaque.
 */
export function svgColor(color) {
    const c = parseColor(color);
    if (c) return { value: `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`, alpha: c[3] };
    if (typeof color !== 'string') return null;
    const name = color.trim().toLowerCase();
    if (name === 'transparent') return { value: '#000000', alpha: 0 };
    return /^[a-z]+$/.test(name) ? { value: name, alpha: 1 } : null;
}

// Caractères interdits en XML
const FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u{FFFE}\u{FFFF}]/gu;

/** Texte venu de l'extérieur, sans les caractères interdits en XML (dont PREFIX). */
const clean = text => String(text).replace(FORBIDDEN, '');

const entities = text =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

/** Texte sûr dans un attribut ou un élément XML (sans les caractères interdits en XML). */
export function escapeXml(text) {
    return entities(clean(text));
}

/**
 * Identifiant XML valide tiré d'un nom de calque (« fond » → fond, « 2 » → _2). Un nom qui a
 * la forme des identifiants des définitions (vs<empreinte>-<n>) est précédé de « _ ».
 */
function xmlId(name) {
    const id = String(name).replace(/[^\p{L}\p{N}_.-]/gu, '-');
    return /^[\p{L}_]/u.test(id) && !/^vs[0-9a-z]+-\d+$/.test(id) ? id : `_${id}`;
}

/** Empreinte courte d'une chaîne (FNV-1a 32 bits, en base 36). */
function hashText(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------------------
// TRANSFORMATIONS (matrice du canvas : x' = a·x + c·y + e, y' = b·x + d·y + f)
// ---------------------------------------------------------------------------

const IDENTITY = [1, 0, 0, 1, 0, 0];

const multiply = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [
    a * A + c * B,
    b * A + d * B,
    a * C + c * D,
    b * C + d * D,
    a * E + c * F + e,
    b * E + d * F + f,
];

const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

const isIdentity = m => m.every((v, i) => Math.abs(v - IDENTITY[i]) < EPS);

const matrixText = m => `matrix(${m.map(num).join(' ')})`;

/**
 * Matrice sans déformation (rotation, translation, échelle uniforme, éventuellement
 * symétrie) : { scale, angle (radians), flip } ; null sinon. Le moteur n'emploie que
 * translate et rotate ; une échelle non uniforme déformerait cercles et traits.
 */
function similarity([a, b, c, d]) {
    const scale = Math.hypot(a, b);
    if (Math.abs(Math.hypot(c, d) - scale) > EPS * Math.max(1, scale)) return null;
    if (Math.abs(a * c + b * d) > EPS * Math.max(1, scale * scale)) return null;
    return { scale, angle: Math.atan2(b, a), flip: a * d - b * c < 0 };
}

/** Angle en degrés ramené à ]-180, 180]. */
function degrees(rad) {
    let deg = ((rad * 180) / Math.PI) % 360;
    if (deg > 180) deg -= 360;
    if (deg <= -180) deg += 360;
    return deg;
}

/** L'angle est-il un multiple de 90° (rectangle resté droit) ? */
const isRightAngle = rad => {
    const q = rad / (Math.PI / 2);
    return Math.abs(q - Math.round(q)) < 1e-9;
};

// ---------------------------------------------------------------------------
// DÉGRADÉS, MOTIFS, FILTRES
// ---------------------------------------------------------------------------

class SvgGradient {
    constructor(type, coords) {
        this.type = type; // 'linear' : [x0, y0, x1, y1] ; 'radial' : [x0, y0, r0, x1, y1, r1]
        this.coords = coords;
        this.stops = [];
    }

    addColorStop(offset, color) {
        const at = Number(offset);
        if (!(at >= 0 && at <= 1))
            throw new DOMException(`Arrêt hors de [0, 1] : ${offset}`, 'IndexSizeError');
        const c = svgColor(color);
        if (!c) throw new DOMException(`Couleur non reconnue : ${color}`, 'SyntaxError');
        this.stops.push({ at, ...c });
    }

    /** Un dégradé qui ne peint rien (canvas : vecteur nul, ou deux cercles identiques). */
    get empty() {
        const k = this.coords;
        if (this.type === 'linear')
            return Math.abs(k[0] - k[2]) < EPS && Math.abs(k[1] - k[3]) < EPS;
        return (
            Math.abs(k[0] - k[3]) < EPS &&
            Math.abs(k[1] - k[4]) < EPS &&
            Math.abs(k[2] - k[5]) < EPS
        );
    }

    /**
     * Définition SVG sans identifiant ; `matrix` : transformation au moment de peindre.
     * `white` : mêmes opacités, couleurs blanches (copie d'un masque).
     */
    markup(matrix, white = false) {
        const k = this.coords.map(num);
        const units = 'gradientUnits="userSpaceOnUse"';
        const transform = isIdentity(matrix) ? '' : ` gradientTransform="${matrixText(matrix)}"`;
        // Arrêts triés par position (tri stable : à position égale, l'ordre d'ajout)
        const stops = [...this.stops]
            .sort((p, q) => p.at - q.at)
            .map(
                s =>
                    `<stop offset="${num(s.at)}" stop-color="${white ? '#ffffff' : escapeXml(s.value)}"${
                        s.alpha < 1 ? ` stop-opacity="${opacityText(s.alpha)}"` : ''
                    }/>`
            )
            .join('');
        if (this.type === 'linear')
            return `<linearGradient ${units} x1="${k[0]}" y1="${k[1]}" x2="${k[2]}" y2="${k[3]}"${transform}>${stops}</linearGradient>`;
        // Canvas : cercle de départ (x0, y0, r0) et d'arrivée (x1, y1, r1) ; SVG : foyer et cercle
        const focus = k[0] === k[3] && k[1] === k[4] ? '' : ` fx="${k[0]}" fy="${k[1]}"`;
        const fr = this.coords[2] > 0 ? ` fr="${k[2]}"` : '';
        return `<radialGradient ${units} cx="${k[3]}" cy="${k[4]}" r="${k[5]}"${focus}${fr}${transform}>${stops}</radialGradient>`;
    }
}

/** Motif (texture) : une image du moteur de textures, répétée. */
class SvgPattern {
    constructor(image, repetition) {
        this.image = image;
        this.repetition = repetition || 'repeat';
    }
}

// Motifs déjà encodés en PNG, par moteur de textures : clé → adresse data:
const textureURIs = new WeakMap();

function textureURI(tex, key) {
    if (!textureURIs.has(tex)) textureURIs.set(tex, new Map());
    const uris = textureURIs.get(tex);
    if (!uris.has(key)) uris.set(key, pngDataURI(tex.pixels(key), tex.w, tex.h));
    return uris.get(key);
}

/**
 * Filtre d'ombre en primitives SVG 1.1 (feDropShadow n'est pas lu par Inkscape) : flou de
 * l'alpha de la forme (écart type = shadowBlur / 2, comme le canvas), décalage, couleur, puis
 * la forme par-dessus. VectorCraft le lit comme une ombre portée. La zone du filtre couvre
 * tout le canvas : l'ombre n'est coupée qu'à ses bords. `white` : ombre blanche (masque).
 */
function shadowFilter({ color, blur, dx, dy }, [width, height], { white = false } = {}) {
    const sd = blur / 2;
    const flood = white ? '#ffffff' : color.value;
    return (
        `<filter filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}" color-interpolation-filters="sRGB">` +
        (sd > 0 ? `<feGaussianBlur in="SourceAlpha" stdDeviation="${num(sd)}"/>` : '') +
        `<feOffset${sd > 0 ? '' : ' in="SourceAlpha"'} dx="${num(dx)}" dy="${num(dy)}" result="ombre"/>` +
        `<feFlood flood-color="${escapeXml(flood)}"${color.alpha < 1 ? ` flood-opacity="${opacityText(color.alpha)}"` : ''}/>` +
        '<feComposite in2="ombre" operator="in"/>' +
        '<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>' +
        '</filter>'
    );
}

// ---------------------------------------------------------------------------
// DOCUMENT : définitions partagées par tous les canvas d'un même rendu
// ---------------------------------------------------------------------------

class SvgDocument {
    constructor({ textures = true } = {}) {
        this.textures = textures;
        this.defs = new Map(); // définition → numéro (l'identifiant reçoit un préfixe à l'écriture)
        this.patterns = new Map(); // clé du motif → numéro de son <pattern> de base
        this.missing = new Set(); // ce que le SVG ne reproduit pas
    }

    /** Numéro d'une définition (une seule fois par définition identique). */
    define(markup) {
        if (!this.defs.has(markup)) this.defs.set(markup, this.defs.size + 1);
        return this.defs.get(markup);
    }

    /**
     * Numéro du <pattern> d'une texture peinte avec la matrice `matrix` ; null si l'image
     * n'est pas un motif du moteur de textures. Le motif de base contient l'image PNG (une
     * seule fois par texture) ; une autre matrice donne un motif dérivé, qui la reprend.
     */
    pattern(pattern, matrix) {
        const tex = env.texEngine;
        const key = typeof tex?.keyOf === 'function' ? tex.keyOf(pattern.image) : null;
        if (!key || pattern.repetition !== 'repeat') return null;
        if (!this.patterns.has(key)) {
            const size = `width="${tex.w}" height="${tex.h}"`;
            const image = `<image ${size} xlink:href="${textureURI(tex, key)}"/>`;
            this.patterns.set(
                key,
                this.define(`<pattern patternUnits="userSpaceOnUse" ${size}>${image}</pattern>`)
            );
        }
        const base = this.patterns.get(key);
        if (isIdentity(matrix)) return base;
        return this.define(
            `<pattern xlink:href="#${PREFIX}${base}" patternTransform="${matrixText(matrix)}"/>`
        );
    }
}

// ---------------------------------------------------------------------------
// CONTEXTE 2D
// ---------------------------------------------------------------------------

const initialState = () => ({
    matrix: IDENTITY,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDash: [],
    lineDashOffset: 0,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0, 0, 0, 0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
});

const finite = (...v) => v.every(Number.isFinite);
const isStyle = v => v instanceof SvgGradient || v instanceof SvgPattern || svgColor(v) !== null;

/**
 * Contexte 2D qui enregistre le dessin du moteur sous forme d'éléments SVG. Il reprend la
 * sémantique du canvas pour les fonctions employées par le moteur : pile save/restore,
 * transformations, tracés (un point courant, des sous-tracés), valeurs invalides ignorées.
 */
export class SvgContext {
    constructor(canvas, doc) {
        this.canvas = canvas;
        this._doc = doc;
        this._state = initialState();
        this._stack = [];
        this._path = []; // sous-tracés, en coordonnées finales
        this._pathVersion = 0; // change à chaque modification du tracé
        this._items = []; // éléments et calques, dans l'ordre du dessin
    }

    // --- État ---

    save() {
        this._stack.push({ ...this._state, lineDash: [...this._state.lineDash] });
    }

    restore() {
        if (this._stack.length) this._state = this._stack.pop();
    }

    get fillStyle() {
        return this._state.fillStyle;
    }
    set fillStyle(v) {
        if (isStyle(v)) this._state.fillStyle = v;
    }
    get strokeStyle() {
        return this._state.strokeStyle;
    }
    set strokeStyle(v) {
        if (isStyle(v)) this._state.strokeStyle = v;
    }
    get lineWidth() {
        return this._state.lineWidth;
    }
    set lineWidth(v) {
        if (Number.isFinite(v) && v > 0) this._state.lineWidth = v;
    }
    get lineCap() {
        return this._state.lineCap;
    }
    set lineCap(v) {
        if (['butt', 'round', 'square'].includes(v)) this._state.lineCap = v;
    }
    get lineJoin() {
        return this._state.lineJoin;
    }
    set lineJoin(v) {
        if (['miter', 'round', 'bevel'].includes(v)) this._state.lineJoin = v;
    }
    get miterLimit() {
        return this._state.miterLimit;
    }
    set miterLimit(v) {
        if (Number.isFinite(v) && v > 0) this._state.miterLimit = v;
    }
    get lineDashOffset() {
        return this._state.lineDashOffset;
    }
    set lineDashOffset(v) {
        if (Number.isFinite(v)) this._state.lineDashOffset = v;
    }
    get globalAlpha() {
        return this._state.globalAlpha;
    }
    set globalAlpha(v) {
        if (Number.isFinite(v) && v >= 0 && v <= 1) this._state.globalAlpha = v;
    }
    get globalCompositeOperation() {
        return this._state.globalCompositeOperation;
    }
    set globalCompositeOperation(v) {
        if (COMPOSITE_OPS.has(v)) this._state.globalCompositeOperation = v;
    }
    get shadowBlur() {
        return this._state.shadowBlur;
    }
    set shadowBlur(v) {
        if (Number.isFinite(v) && v >= 0) this._state.shadowBlur = v;
    }
    get shadowColor() {
        return this._state.shadowColor;
    }
    set shadowColor(v) {
        if (svgColor(v)) this._state.shadowColor = v;
    }
    get shadowOffsetX() {
        return this._state.shadowOffsetX;
    }
    set shadowOffsetX(v) {
        if (Number.isFinite(v)) this._state.shadowOffsetX = v;
    }
    get shadowOffsetY() {
        return this._state.shadowOffsetY;
    }
    set shadowOffsetY(v) {
        if (Number.isFinite(v)) this._state.shadowOffsetY = v;
    }
    get font() {
        return this._state.font;
    }
    set font(v) {
        this._state.font = String(v);
    }
    get textAlign() {
        return this._state.textAlign;
    }
    set textAlign(v) {
        if (['start', 'end', 'left', 'right', 'center'].includes(v)) this._state.textAlign = v;
    }
    get textBaseline() {
        return this._state.textBaseline;
    }
    set textBaseline(v) {
        if (['top', 'hanging', 'middle', 'alphabetic', 'ideographic', 'bottom'].includes(v))
            this._state.textBaseline = v;
    }

    setLineDash(segments) {
        const list = [...segments].map(Number);
        if (!list.every(v => Number.isFinite(v) && v >= 0)) return;
        this._state.lineDash = list.length % 2 ? [...list, ...list] : list;
    }

    getLineDash() {
        return [...this._state.lineDash];
    }

    // --- Transformations ---

    translate(x, y) {
        if (finite(x, y)) this._transform([1, 0, 0, 1, x, y]);
    }

    rotate(angle) {
        if (finite(angle))
            this._transform([
                Math.cos(angle),
                Math.sin(angle),
                -Math.sin(angle),
                Math.cos(angle),
                0,
                0,
            ]);
    }

    scale(x, y) {
        if (finite(x, y)) this._transform([x, 0, 0, y, 0, 0]);
    }

    transform(a, b, c, d, e, f) {
        if (finite(a, b, c, d, e, f)) this._transform([a, b, c, d, e, f]);
    }

    setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
        if (typeof a === 'object' && a !== null) ({ a, b, c, d, e, f } = a);
        if (finite(a, b, c, d, e, f)) this._state.matrix = [a, b, c, d, e, f];
    }

    resetTransform() {
        this._state.matrix = IDENTITY;
    }

    getTransform() {
        const [a, b, c, d, e, f] = this._state.matrix;
        return { a, b, c, d, e, f };
    }

    _transform(m) {
        this._state.matrix = multiply(this._state.matrix, m);
    }

    /** Transformation courante, qui doit rester sans déformation (voir similarity). */
    _similarity() {
        const sim = similarity(this._state.matrix);
        if (!sim) throw new Error('Rendu SVG : échelle non uniforme non prise en charge.');
        return sim;
    }

    _point(x, y) {
        return apply(this._state.matrix, x, y);
    }

    // --- Tracés (coordonnées finales, comme le canvas qui transforme chaque point ajouté) ---

    beginPath() {
        this._path = [];
        this._pathVersion++;
    }

    get _current() {
        return this._path[this._path.length - 1];
    }

    moveTo(x, y) {
        if (!finite(x, y)) return;
        const [X, Y] = this._point(x, y);
        this._path.push({ x: X, y: Y, segs: [], closed: false, shape: null });
        this._pathVersion++;
    }

    /** Ajoute un segment au sous-tracé courant ; un segment ajouté défait une forme simple. */
    _push(seg) {
        const sub = this._current;
        sub.segs.push(seg);
        sub.shape = null;
        this._pathVersion++;
    }

    lineTo(x, y) {
        if (!finite(x, y)) return;
        if (!this._current) return this.moveTo(x, y);
        this._push(['L', ...this._point(x, y)]);
    }

    quadraticCurveTo(cpx, cpy, x, y) {
        if (!finite(cpx, cpy, x, y)) return;
        if (!this._current) this.moveTo(cpx, cpy);
        this._push(['Q', ...this._point(cpx, cpy), ...this._point(x, y)]);
    }

    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
        if (!finite(c1x, c1y, c2x, c2y, x, y)) return;
        if (!this._current) this.moveTo(c1x, c1y);
        this._push(['C', ...this._point(c1x, c1y), ...this._point(c2x, c2y), ...this._point(x, y)]);
    }

    arc(x, y, r, start, end, counterclockwise = false) {
        if (!finite(x, y, r, start, end)) return;
        if (r < 0) throw new DOMException(`Rayon négatif : ${r}`, 'IndexSizeError');
        const sim = this._similarity();
        // Balayage, comme le canvas : un tour complet au-delà de 2π, sinon l'écart ramené à [0, 2π[
        const full = counterclockwise ? start - end >= TAU : end - start >= TAU;
        let sweep = full
            ? TAU
            : (((counterclockwise ? start - end : end - start) % TAU) + TAU) % TAU;
        if (counterclockwise) sweep = -sweep;
        const at = a => this._point(x + r * Math.cos(a), y + r * Math.sin(a));
        // Le canvas relie le point courant au début de l'arc, ou y commence un sous-tracé
        const fresh = !this._current;
        if (fresh) this.moveTo(x + r * Math.cos(start), y + r * Math.sin(start));
        else this._push(['L', ...at(start)]);
        // Arcs d'au plus un demi-tour : un cercle complet en demande deux
        const pieces = Math.ceil(Math.abs(sweep) / Math.PI - 1e-12);
        const R = r * sim.scale;
        const clockwise = sweep > 0 !== sim.flip;
        for (let k = 1; k <= pieces; k++)
            this._push(['A', R, 0, clockwise ? 1 : 0, ...at(start + (sweep * k) / pieces)]);
        if (fresh && full) {
            const [cx, cy] = this._point(x, y);
            // Angle de départ, en coordonnées finales : il compte pour les pointillés
            this._current.shape = {
                type: 'circle',
                cx,
                cy,
                r: R,
                start: start + sim.angle,
                clockwise,
            };
        }
    }

    rect(x, y, w, h) {
        if (!finite(x, y, w, h)) return;
        const corners = [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
        ].map(([px, py]) => this._point(px, py));
        this._path.push({
            x: corners[0][0],
            y: corners[0][1],
            segs: corners.slice(1).map(p => ['L', ...p]),
            closed: true,
            shape: { type: 'rect', x, y, w, h, matrix: this._state.matrix },
        });
        // Le canvas ouvre ensuite un nouveau sous-tracé au point (x, y)
        this._path.push({
            x: corners[0][0],
            y: corners[0][1],
            segs: [],
            closed: false,
            shape: null,
        });
        this._pathVersion++;
    }

    closePath() {
        const sub = this._current;
        if (!sub) return;
        if (sub.segs.length) sub.closed = true;
        // Le point courant revient au début du sous-tracé, qui recommence là
        this._path.push({ x: sub.x, y: sub.y, segs: [], closed: false, shape: null });
        this._pathVersion++;
    }

    // --- Peinture ---

    fill(rule = 'nonzero') {
        this._paint(this._path, {
            fill: true,
            version: this._pathVersion,
            evenodd: rule === 'evenodd',
        });
    }

    stroke() {
        this._paint(this._path, { stroke: true, version: this._pathVersion });
    }

    fillRect(x, y, w, h) {
        if (finite(x, y, w, h)) this._paint(this._rectPath(x, y, w, h), { fill: true });
    }

    strokeRect(x, y, w, h) {
        if (finite(x, y, w, h)) this._paint(this._rectPath(x, y, w, h), { stroke: true });
    }

    /** Sous-tracé d'un rectangle, sans toucher au tracé courant. */
    _rectPath(x, y, w, h) {
        const saved = [this._path, this._pathVersion];
        this._path = [];
        this.rect(x, y, w, h);
        const path = this._path;
        [this._path, this._pathVersion] = saved;
        return path;
    }

    clearRect(x, y, w, h) {
        if (!finite(x, y, w, h)) return;
        // Effacer toute la surface revient à oublier ce qui a été dessiné
        const xs = [],
            ys = [];
        for (const [px, py] of [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
        ]) {
            const [X, Y] = this._point(px, py);
            xs.push(X);
            ys.push(Y);
        }
        const sim = similarity(this._state.matrix);
        const covers =
            sim &&
            isRightAngle(sim.angle) &&
            Math.min(...xs) <= 0 &&
            Math.min(...ys) <= 0 &&
            Math.max(...xs) >= this.canvas.width &&
            Math.max(...ys) >= this.canvas.height;
        if (covers) this._items = [];
        else if (this._items.length) this._doc.missing.add('clearRect');
    }

    fillText(text, x, y) {
        this._text(text, x, y, { fill: true });
    }

    strokeText(text, x, y) {
        this._text(text, x, y, { stroke: true });
    }

    /** Pose d'un calque : son canvas SVG devient un groupe. */
    drawImage(image, dx = 0, dy = 0, dw, dh) {
        if (!(image instanceof SvgCanvas)) {
            this._doc.missing.add('images');
            return;
        }
        const s = this._state;
        if (s.globalAlpha === 0) return;
        let matrix = multiply(s.matrix, [1, 0, 0, 1, dx, dy]);
        if (dw !== undefined && dh !== undefined)
            matrix = multiply(matrix, [dw / image.width, 0, 0, dh / image.height, 0, 0]);
        if (this._shadow()) this._doc.missing.add('shadows');
        const op = this._op();
        this._items.push({ kind: 'layer', canvas: image, opacity: s.globalAlpha, op, matrix });
    }

    createLinearGradient(x0, y0, x1, y1) {
        return new SvgGradient('linear', [x0, y0, x1, y1].map(Number));
    }

    createRadialGradient(x0, y0, r0, x1, y1, r1) {
        if (r0 < 0 || r1 < 0) throw new DOMException('Rayon négatif', 'IndexSizeError');
        return new SvgGradient('radial', [x0, y0, r0, x1, y1, r1].map(Number));
    }

    createPattern(image, repetition) {
        return new SvgPattern(image, repetition);
    }

    // --- Éléments ---

    /**
     * Ombre peinte avec la forme (couleur non transparente et flou ou décalage) :
     * { color, blur, dx, dy }, ou null. Comme sur le canvas, le flou et le décalage sont en
     * pixels de l'image : ils ne suivent pas la transformation courante.
     */
    _shadow() {
        const s = this._state;
        const color = svgColor(s.shadowColor);
        if (!color || color.alpha <= 0) return null;
        if (!(s.shadowBlur > 0 || s.shadowOffsetX !== 0 || s.shadowOffsetY !== 0)) return null;
        return { color, blur: s.shadowBlur, dx: s.shadowOffsetX, dy: s.shadowOffsetY };
    }

    /**
     * Opération de l'élément : '' (superposition normale), un mode de fusion CSS,
     * 'plus-lighter', 'source-atop' ou 'destination-over'. Un autre mode de composition
     * n'est pas reproduit : relevé dans `missing`, l'élément est posé normalement.
     */
    _op() {
        const op = this._state.globalCompositeOperation;
        if (op === 'source-over') return '';
        if (BLEND_MODES.has(op) || op === 'source-atop' || op === 'destination-over') return op;
        if (op === 'lighter') return 'plus-lighter';
        this._doc.missing.add(op);
        return '';
    }

    /**
     * Peinture d'un style, avec son opacité ; null si rien n'est peint.
     *   couleur : { value, opacity } ; dégradé : { def, opacity, gradient, matrix } ;
     *   motif : { def, opacity, pattern: true }
     */
    _paintOf(style) {
        const alpha = this._state.globalAlpha;
        if (style instanceof SvgPattern) {
            // textures: false les omet volontairement
            if (!this._doc.textures || alpha <= 0) return null;
            const def = this._doc.pattern(style, this._state.matrix);
            if (def === null) {
                this._doc.missing.add('textures');
                return null;
            }
            return { def, opacity: alpha, pattern: true };
        }
        if (style instanceof SvgGradient) {
            if (style.empty || alpha <= 0) return null;
            const matrix = this._state.matrix;
            const def = this._doc.define(style.markup(matrix));
            return { def, opacity: alpha, gradient: style, matrix };
        }
        const c = svgColor(style);
        const opacity = c ? c.alpha * alpha : 0;
        return opacity > 0 ? { value: c.value, opacity } : null;
    }

    _paint(path, { fill = false, stroke = false, version = null, evenodd = false }) {
        const s = this._state;
        const paint = this._paintOf(fill ? s.fillStyle : s.strokeStyle);
        if (!paint) return;
        const shadow = this._shadow();
        const op = this._op();
        const sim = stroke ? this._similarity() : null;
        const strokeAttrs = stroke
            ? {
                  width: s.lineWidth * sim.scale,
                  dash: s.lineDash.map(v => v * sim.scale),
                  dashOffset: s.lineDashOffset * sim.scale,
                  cap: s.lineCap,
                  join: s.lineJoin,
                  miterLimit: s.miterLimit,
              }
            : null;

        // Contour d'un tracé tout juste rempli : ajouté au même élément (fill puis stroke).
        // Pas avec une ombre : le canvas ombre le remplissage et le contour séparément.
        const last = this._items[this._items.length - 1];
        if (
            stroke &&
            version !== null &&
            last?.kind === 'shape' &&
            last.version === version &&
            !last.stroke &&
            !last.shadow &&
            !shadow &&
            last.op === op
        ) {
            last.stroke = { ...paint, ...strokeAttrs };
            return;
        }
        const subpaths = visibleSubpaths(path);
        if (!subpaths.length) return;
        this._items.push({
            kind: 'shape',
            subpaths,
            fill: fill ? paint : null,
            stroke: stroke ? { ...paint, ...strokeAttrs } : null,
            evenodd,
            op,
            shadow,
            version,
            size: [this.canvas.width, this.canvas.height],
        });
    }

    _text(text, x, y, { fill = false, stroke = false }) {
        if (!finite(x, y)) return;
        const s = this._state;
        const paint = this._paintOf(fill ? s.fillStyle : s.strokeStyle);
        if (!paint) return;
        if (this._shadow()) this._doc.missing.add('shadows');
        const sim = this._similarity();
        const [X, Y] = this._point(x, y);
        this._items.push({
            kind: 'text',
            text: String(text),
            x: X,
            y: Y,
            angle: sim.angle,
            font: s.font,
            align: s.textAlign,
            baseline: s.textBaseline,
            fill: fill ? paint : null,
            stroke: stroke
                ? {
                      ...paint,
                      width: s.lineWidth * sim.scale,
                      dash: [],
                      cap: s.lineCap,
                      join: s.lineJoin,
                      miterLimit: s.miterLimit,
                      dashOffset: 0,
                  }
                : null,
            op: this._op(),
        });
    }
}

/**
 * Sous-tracés qui laissent une trace : sans les segments de longueur nulle (le canvas les
 * ignore, alors qu'un SVG y poserait l'extrémité d'un trait arrondi), sans sous-tracé vide.
 */
function visibleSubpaths(path) {
    const out = [];
    for (const sub of path) {
        let [px, py] = [sub.x, sub.y];
        const segs = [];
        for (const seg of sub.segs) {
            const [x, y] = seg.slice(-2);
            const still = (qx, qy) => Math.abs(qx - px) < EPS && Math.abs(qy - py) < EPS;
            let zero = still(x, y);
            if (seg[0] === 'A') zero ||= seg[1] < EPS;
            else if (seg[0] !== 'L')
                // Courbe : nulle si ses points de contrôle sont eux aussi au point courant
                for (let i = 1; i < seg.length - 2; i += 2) zero &&= still(seg[i], seg[i + 1]);
            if (zero) continue;
            segs.push(seg);
            [px, py] = [x, y];
        }
        if (!segs.length) continue;
        out.push({ ...sub, segs, shape: segs.length === sub.segs.length ? sub.shape : null });
    }
    return out;
}

// ---------------------------------------------------------------------------
// CANVAS
// ---------------------------------------------------------------------------

/** Faux canvas : width, height, getContext('2d'). `layer` : nom du calque qu'il porte. */
export class SvgCanvas {
    constructor(width, height, doc = new SvgDocument()) {
        this.width = width;
        this.height = height;
        this.layer = null;
        this._ctx = new SvgContext(this, doc);
    }

    getContext(type) {
        return type === '2d' ? this._ctx : null;
    }
}

// ---------------------------------------------------------------------------
// ÉCRITURE DU SVG
// ---------------------------------------------------------------------------

const pointsText = points => points.map(([x, y]) => `${num(x)},${num(y)}`).join(' ');

/** Chemin SVG (attribut d) de sous-tracés. */
function pathData(subpaths) {
    return subpaths
        .map(sub => {
            const parts = [`M${num(sub.x)} ${num(sub.y)}`];
            for (const [op, ...v] of sub.segs) {
                if (op === 'A')
                    parts.push(
                        `A${num(v[0])} ${num(v[0])} 0 ${v[1]} ${v[2]} ${num(v[3])} ${num(v[4])}`
                    );
                else parts.push(`${op}${v.map(num).join(' ')}`);
            }
            if (sub.closed) parts.push('Z');
            return parts.join(' ');
        })
        .join(' ');
}

/**
 * Élément SVG d'une forme : { tag, attrs } ; la forme la plus simple qui reproduit le
 * tracé (cercle, rectangle, ligne, polygone), sinon un <path>. `dashed` : les pointillés
 * dépendent du point de départ et du sens du tracé, qu'un élément simple doit garder.
 * `plain` : pas d'attribut transform (un dégradé, un motif ou une ombre se placent dans le
 * repère de l'élément : sans transformation, c'est celui de l'image, comme sur le canvas).
 */
function shapeElement(subpaths, dashed, plain) {
    if (subpaths.length === 1) {
        const sub = subpaths[0];
        const { shape } = sub;
        if (shape?.type === 'circle' && (shape.clockwise || !dashed)) {
            const attrs = { cx: num(shape.cx), cy: num(shape.cy), r: num(shape.r) };
            const turn = degrees(shape.start);
            const turned = dashed && Math.abs(turn) > 1e-9;
            if (turned) attrs.transform = `rotate(${num(turn)} ${attrs.cx} ${attrs.cy})`;
            if (!(turned && plain)) return { tag: 'circle', attrs };
        }
        if (shape?.type === 'rect') {
            const rect = rectElement(shape, dashed);
            if (rect && !(plain && rect.attrs.transform)) return rect;
        }
        if (sub.segs.every(seg => seg[0] === 'L')) {
            const points = [[sub.x, sub.y], ...sub.segs.map(seg => seg.slice(1))];
            if (sub.closed) return { tag: 'polygon', attrs: { points: pointsText(points) } };
            if (points.length === 2) {
                const [[x1, y1], [x2, y2]] = points;
                return {
                    tag: 'line',
                    attrs: { x1: num(x1), y1: num(y1), x2: num(x2), y2: num(y2) },
                };
            }
            return { tag: 'polyline', attrs: { points: pointsText(points) } };
        }
    }
    return { tag: 'path', attrs: { d: pathData(subpaths) } };
}

/** Rectangle : droit si la rotation est un multiple de 90°, sinon tourné autour d'un coin. */
function rectElement({ x, y, w, h, matrix }, dashed) {
    const sim = similarity(matrix);
    if (!sim || sim.flip) return null;
    if (w < 0 || h < 0) {
        // Le canvas trace alors le rectangle depuis un autre coin : sans pointillés, même forme
        if (dashed) return null;
        if (w < 0) [x, w] = [x + w, -w];
        if (h < 0) [y, h] = [y + h, -h];
    }
    const [X, Y] = apply(matrix, x, y);
    const W = w * sim.scale,
        H = h * sim.scale;
    if (isRightAngle(sim.angle) && !(dashed && Math.abs(degrees(sim.angle)) > 1e-9)) {
        const corners = [
            [x, y],
            [x + w, y + h],
        ].map(([px, py]) => apply(matrix, px, py));
        const left = Math.min(corners[0][0], corners[1][0]);
        const top = Math.min(corners[0][1], corners[1][1]);
        const quarter = Math.round(sim.angle / (Math.PI / 2));
        const [rw, rh] = quarter % 2 ? [H, W] : [W, H];
        return {
            tag: 'rect',
            attrs: { x: num(left), y: num(top), width: num(rw), height: num(rh) },
        };
    }
    return {
        tag: 'rect',
        attrs: {
            x: num(X),
            y: num(Y),
            width: num(W),
            height: num(H),
            transform: `rotate(${num(degrees(sim.angle))} ${num(X)} ${num(Y)})`,
        },
    };
}

/**
 * Attributs écrits par ce module. Les valeurs venues de l'extérieur (nom d'un calque, police)
 * passent d'abord par clean ; PREFIX, dans les renvois vers les définitions, est gardé.
 */
const attrsText = attrs =>
    Object.entries(attrs)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(
            ([k, v]) =>
                ` ${k}="${entities(String(v).replace(FORBIDDEN, c => (c === PREFIX ? c : '')))}"`
        )
        .join('');

/**
 * Opération d'un élément ou d'un calque en attributs : mode de fusion CSS (style), ou
 * classe du mode additif. source-atop et destination-over se règlent par la structure.
 */
function opAttrs(op, w) {
    if (op === 'plus-lighter') {
        w.lighter = true;
        return { class: LIGHTER_CLASS };
    }
    return BLEND_MODES.has(op) ? { style: `mix-blend-mode:${op}` } : {};
}

/**
 * Attributs de peinture : fill, stroke et leurs réglages. Un dégradé ou un motif est
 * désigné par son numéro de définition. `white` : copie blanche (masque), sans fusion.
 */
function paintAttrs({ fill, stroke, evenodd, op }, w, white = false) {
    const paint = p => {
        if (!white) return p.def ? ref(p.def) : p.value;
        if (p.gradient) return ref(w.doc.define(p.gradient.markup(p.matrix, true)));
        return '#ffffff';
    };
    const attrs = {};
    attrs.fill = fill ? paint(fill) : 'none';
    if (fill && fill.opacity < 1) attrs['fill-opacity'] = opacityText(fill.opacity);
    if (fill && evenodd) attrs['fill-rule'] = 'evenodd';
    if (stroke) {
        attrs.stroke = paint(stroke);
        if (stroke.opacity < 1) attrs['stroke-opacity'] = opacityText(stroke.opacity);
        attrs['stroke-width'] = num(stroke.width);
        if (stroke.dash.length && stroke.dash.some(v => v > 0)) {
            attrs['stroke-dasharray'] = stroke.dash.map(num).join(' ');
            if (stroke.dashOffset) attrs['stroke-dashoffset'] = num(stroke.dashOffset);
        }
        if (stroke.cap !== 'butt') attrs['stroke-linecap'] = stroke.cap;
        if (stroke.join !== 'miter') attrs['stroke-linejoin'] = stroke.join;
        if (stroke.miterLimit !== 10) attrs['stroke-miterlimit'] = num(stroke.miterLimit);
    }
    return white ? attrs : { ...attrs, ...opAttrs(op, w) };
}

const TEXT_ANCHOR = { start: 'start', left: 'start', center: 'middle', end: 'end', right: 'end' };
const BASELINE = {
    top: 'text-before-edge',
    hanging: 'hanging',
    middle: 'central',
    alphabetic: '',
    ideographic: 'ideographic',
    bottom: 'text-after-edge',
};

/** Un élément de forme peut-il porter une transformation ? (voir shapeElement) */
const plainShape = item => Boolean(item.shadow || item.fill?.def || item.stroke?.def);

/** Attributs de géométrie d'une forme : { tag, attrs }. */
function shapeOf(item) {
    const dashed = Boolean(item.stroke?.dash.some(v => v > 0));
    return shapeElement(item.subpaths, dashed, plainShape(item));
}

/**
 * Éléments d'une liste (calque ou image entière), dans l'ordre du canvas :
 *   destination-over  l'élément passe avant ce qui est déjà posé (enveloppé dans un groupe
 *                     isolé s'il contient des modes de fusion, qui ne doivent pas le voir) ;
 *   source-atop       l'élément est masqué par ce qui est déjà posé : une copie blanche de
 *                     ces éléments (avec leurs ombres) sert de masque de luminance.
 * Sur le canvas, source-atop garde l'opacité de ce qui est dessous ; le masque s'en approche
 * (il n'en diffère qu'aux pixels semi-transparents, bords et ombres). Il est lu partout,
 * contrairement à mask-type="alpha" (ignoré par Inkscape) ou à un filtre (VectorCraft).
 */
function itemsMarkup(items, indent, w) {
    let out = [];
    const below = []; // éléments qui donnent leur opacité au masque d'un source-atop
    let blended = false;
    for (const item of items) {
        if (item.op === 'source-atop') {
            if (!below.length) continue; // rien dessous : rien n'est visible
            const [width, height] = item.size ?? w.size;
            const mask = w.doc.define(
                `<mask maskUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">${below
                    .map(b => whiteMarkup(b, w))
                    .join('')}</mask>`
            );
            out.push(itemMarkup(item, indent, w, { mask: ref(mask) }));
            continue;
        }
        if (item.op === 'destination-over') {
            const pad = '  '.repeat(indent);
            const above = blended
                ? [
                      `${pad}<g style="isolation:isolate">\n${out
                          .join('')
                          .replace(/^(?=.)/gm, '  ')}${pad}</g>\n`,
                  ]
                : out;
            out = [itemMarkup(item, indent, w), ...above];
        } else {
            out.push(itemMarkup(item, indent, w));
            if (item.op) blended = true;
        }
        below.push(item);
    }
    return out.join('');
}

/** Écriture d'un élément ou d'un calque. `extra` : attributs ajoutés (masque). */
function itemMarkup(item, indent, w, extra = {}) {
    const pad = '  '.repeat(indent);
    if (item.kind === 'layer') {
        const { canvas } = item;
        const name = canvas.layer ?? 'layer';
        let id = xmlId(name);
        for (let k = 2; w.used.has(id); k++) id = `${xmlId(name)}-${k}`;
        w.used.add(id);
        const op = opAttrs(item.op, w);
        const style = ['isolation:isolate', op.style].filter(Boolean).join(';');
        const attrs = {
            id,
            'inkscape:groupmode': 'layer',
            'inkscape:label': clean(name),
            class: op.class,
            opacity: item.opacity < 1 ? opacityText(item.opacity) : '',
            transform: isIdentity(item.matrix) ? '' : matrixText(item.matrix),
            style,
            ...extra,
        };
        const children = itemsMarkup(canvas._ctx._items, indent + 1, w);
        return `${pad}<g${attrsText(attrs)}>\n${children}${pad}</g>\n`;
    }
    if (item.kind === 'text') {
        const deg = degrees(item.angle);
        const attrs = {
            x: num(item.x),
            y: num(item.y),
            transform:
                Math.abs(deg) > 1e-9 ? `rotate(${num(deg)} ${num(item.x)} ${num(item.y)})` : '',
            'text-anchor': TEXT_ANCHOR[item.align] === 'start' ? '' : TEXT_ANCHOR[item.align],
            'dominant-baseline': BASELINE[item.baseline],
            ...paintAttrs(item, w),
            ...extra,
        };
        attrs.style = [`font:${clean(item.font)}`, attrs.style].filter(Boolean).join(';');
        return `${pad}<text${attrsText(attrs)}>${escapeXml(item.text)}</text>\n`;
    }
    const { tag, attrs } = shapeOf(item);
    const paint = paintAttrs(item, w);
    const line = more => `${pad}<${tag}${attrsText({ ...attrs, ...paint, ...more })}/>\n`;
    if (!item.shadow) return line(extra);
    // Ombre : la forme posée sur son ombre, en un filtre. Avec un mode de fusion, le canvas
    // fusionne l'ombre puis la forme séparément ; le SVG fusionne les deux ensemble, ce qui
    // ne diffère que là où la forme recouvre sa propre ombre (textures d'Origami : écart
    // négligeable). Un filtre qui ne rendrait que l'ombre n'est pas lu par VectorCraft.
    const filter = w.doc.define(shadowFilter(item.shadow, item.size, {}));
    return line({ ...extra, filter: ref(filter) });
}

/**
 * Copie blanche d'un élément ou d'un calque, pour un masque de luminance : mêmes formes,
 * mêmes opacités, ombres blanches. Les motifs (textures) n'y figurent pas : posés sur une
 * forme qu'ils ne débordent pas, ils n'en changent pas l'opacité.
 */
function whiteMarkup(item, w) {
    if (item.kind === 'layer') {
        const attrs = {
            opacity: item.opacity < 1 ? opacityText(item.opacity) : '',
            transform: isIdentity(item.matrix) ? '' : matrixText(item.matrix),
        };
        const children = item.canvas._ctx._items
            .filter(c => c.op !== 'source-atop')
            .map(c => whiteMarkup(c, w))
            .join('');
        return `<g${attrsText(attrs)}>${children}</g>`;
    }
    if (item.kind !== 'shape') return '';
    const strip = p => (p && !p.pattern ? p : null);
    const copy = { ...item, fill: strip(item.fill), stroke: strip(item.stroke) };
    if (!copy.fill && !copy.stroke) return '';
    const { tag, attrs } = shapeOf(item);
    const filter = item.shadow
        ? { filter: ref(w.doc.define(shadowFilter(item.shadow, item.size, { white: true }))) }
        : {};
    return `<${tag}${attrsText({ ...attrs, ...paintAttrs(copy, w, true), ...filter })}/>`;
}

/**
 * Texte complet du SVG. Les identifiants des définitions portent le caractère PREFIX à la
 * place de leur préfixe : vs<empreinte du SVG écrit sans préfixe>-, pour que deux images
 * posées dans une même page ne partagent un identifiant que si elles sont identiques.
 */
function svgMarkup(root, doc, { width, height, title }) {
    const w = { doc, used: new Set(), lighter: false, size: [width, height] };
    const body = itemsMarkup(root._ctx._items, 1, w);
    const defs = [...doc.defs].map(
        ([markup, n]) => `    ${markup.replace(/^<(\w+)/, `<$1 id="${PREFIX}${n}"`)}\n`
    );
    const xlink = defs.some(d => d.includes('xlink:'));
    const head = attrsText({
        xmlns: SVG_NS,
        'xmlns:xlink': xlink ? XLINK_NS : '',
        'xmlns:inkscape': INKSCAPE_NS,
        width,
        height,
        viewBox: `0 0 ${width} ${height}`,
        role: title ? 'img' : '',
        // Le canvas coupe les angles vifs au-delà de 10 fois l'épaisseur (SVG : 4 par défaut)
        'stroke-miterlimit': 10,
    });
    const text =
        `<svg${head}>\n` +
        (title ? `  <title>${escapeXml(title)}</title>\n` : '') +
        (w.lighter ? `  <style>${LIGHTER_STYLE}</style>\n` : '') +
        (defs.length ? `  <defs>\n${defs.join('')}  </defs>\n` : '') +
        `${body}</svg>\n`;
    if (!doc.defs.size) return text;
    const prefix = `vs${hashText(text.replaceAll(PREFIX, ''))}-`;
    return text.replaceAll(PREFIX, prefix);
}

// ---------------------------------------------------------------------------
// RENDU
// ---------------------------------------------------------------------------

/**
 * Dessine des calques avec le moteur dans des canvas SVG et rend { svg, missing }.
 *   engine    moteur (VisualSeed.engineFor), qui doit dessiner chaque calque par this.draw
 *   layers    calques du document ; settings : réglages de drawLayers ({ id })
 *   options   width, height (1200×750 par défaut) ; textures (true : les motifs chargés par
 *             initTextures sont écrits en PNG ; false : écartés) ; title (élément <title>,
 *             et role="img")
 * missing : ce que le SVG ne reproduit pas (modes de composition rares, images…).
 */
export function renderLayersSVG(engine, seed, layers, settings = {}, options = {}) {
    const width = Math.floor(options.width ?? 1200);
    const height = Math.floor(options.height ?? 750);
    if (!(width >= 1 && height >= 1))
        throw new RangeError(`Dimensions invalides : ${options.width}×${options.height}`);
    const doc = new SvgDocument({ textures: options.textures ?? true });
    const root = new SvgCanvas(width, height, doc);

    // Le moteur dessine chaque calque par this.draw(canvas, graine, calque) : un moteur
    // dérivé note le nom du calque sur son canvas, pour nommer le groupe SVG
    const named = Object.create(engine);
    named.draw = function (canvas, layerSeed, layer, renderOptions) {
        if (canvas instanceof SvgCanvas && canvas.layer === null)
            canvas.layer = layer?.id ?? `layer-${layers.indexOf(layer) + 1}`;
        return engine.draw.call(this, canvas, layerSeed, layer, renderOptions);
    };

    const previous = env.createCanvas;
    env.createCanvas = (w, h) => new SvgCanvas(w, h, doc);
    try {
        named.drawLayers(root, seed, layers, settings);
    } finally {
        env.createCanvas = previous;
    }

    const svg = svgMarkup(root, doc, { width, height, title: options.title });
    return { svg, missing: [...doc.missing].sort() };
}
