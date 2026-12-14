/**
 * engine/v2.js — moteur courant (engineVersion 2).
 *
 * Principes :
 *  - Flux aléatoires indépendants : chaque option et chaque attribut de chaque forme
 *    (type, taille, rotation, couleur, style, position, géométrie) a son propre flux.
 *    Changer un paramètre ne redistribue pas le reste de l'image.
 *  - Toute option peut être un choix : valeur, liste, pondération ou plage {min,max,step}.
 *  - Palettes nommées (PALETTES) ou explicites, couleur "base" pilotable.
 *  - layoutTransform : origine (ancres nommées ou {x,y}), rotation, échelle de la disposition.
 *  - Calques rendus hors écran puis composés (opacité + mode de fusion au niveau du calque),
 *    graine dérivée de l'id du calque (ou d'un autre calque via seedFrom), présence
 *    probabiliste, aplat de couleur (layerFill).
 *  - Dimensions proportionnelles au canvas (référence : 375 px de petit côté).
 *  - sizeField : taille modulée par la position (dégradé, radial, bruit) ; jitter par forme.
 *  - Arbres fractals et spirales variables, blobs symétriques, épaisseur de trait réglable.
 *  - Traits en pointillés (lineDash, lineCap), dégradé de calque (layerGradient), couleur
 *    du contour (outlineColor, outlineShade), contour sans ombre (outlineShadow), lueur
 *    (shadowOffset, shadowBlur), grilles en quinconce et hexagonale, nœuds flottants
 *    (gridJitter). Ces options n'ont d'effet, et
 *    ne laissent de trace dans le dessin, que si elles sont renseignées : un document qui
 *    ne les utilise pas se dessine exactement comme avant leur ajout.
 */

import { env, drawDebugId } from './env.js';
import { createStreams, resolveChoice } from './rng.js';
import { LIMITS, capNumber } from './limits.js';

const TAU = Math.PI * 2;
const REFERENCE_SIZE = 375; // hauteur de référence (canvas 600×375) pour les dimensions des formes

export const SHAPE_DEFAULTS = {
    lines: {
        enabled: true,
        usage: 4,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
    circles: {
        enabled: true,
        usage: 20,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
    discs: {
        enabled: false,
        usage: 0,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
    polygons: {
        enabled: true,
        usage: 20,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
    grids: {
        enabled: false,
        usage: 0,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
    curves: {
        enabled: true,
        usage: 3,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
    blob: {
        enabled: false,
        usage: 0,
        sizeLarge: 40,
        sizeMedium: 40,
        sizeSmall: 20,
        accentUsage: 50,
        foregroundUsage: 30,
    },
    fractalTree: {
        enabled: false,
        usage: 0,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 40,
        foregroundUsage: 40,
    },
    spiralArc: {
        enabled: false,
        usage: 0,
        sizeLarge: 30,
        sizeMedium: 50,
        sizeSmall: 20,
        accentUsage: 50,
        foregroundUsage: 30,
    },
    rhythmicDots: {
        enabled: false,
        usage: 0,
        sizeLarge: 10,
        sizeMedium: 40,
        sizeSmall: 50,
        accentUsage: 60,
        foregroundUsage: 20,
    },
    orbitSystem: {
        enabled: false,
        usage: 0,
        sizeLarge: 30,
        sizeMedium: 50,
        sizeSmall: 20,
        accentUsage: 50,
        foregroundUsage: 30,
    },
    rectangles: {
        enabled: false,
        usage: 0,
        sizeLarge: 20,
        sizeMedium: 50,
        sizeSmall: 30,
        accentUsage: 30,
        foregroundUsage: 40,
    },
};
const SHAPE_FALLBACK = {
    enabled: false,
    usage: 0,
    sizeLarge: 20,
    sizeMedium: 50,
    sizeSmall: 30,
    accentUsage: 30,
    foregroundUsage: 40,
};

// random : angle quelconque · straight : multiples de 90° · fixed : rotationAngles · none : 0
export const ROTATION_MODES = ['random', 'straight', 'fixed', 'none'];

export const LAYOUT_MODES = [
    'random',
    'swarm-small',
    'phyllotaxy',
    'golden-ratio',
    'orthogonal-grid',
    'loose-grid',
    'staggered-grid',
    'hex-grid',
    'corner-arc',
    'curve-track',
    'spiral-layout',
    'euclidean-layout',
];

export const PALETTES = {
    nuit: { background: '#07070d', accent: '#7c6cff', foreground: '#c9c4ff', base: '#2a2950' },
    aube: { background: '#fbeee6', accent: '#e8505b', foreground: '#f9a03f', base: '#7a4e6e' },
    encre: { background: '#f3f0e8', accent: '#111111', foreground: '#555555', base: '#b9b4a8' },
    bauhaus: { background: '#f2f0e6', accent: '#e63946', foreground: '#1d3557', base: '#f4a261' },
    ocean: { background: '#04161f', accent: '#2ec4b6', foreground: '#cbf3f0', base: '#1b4965' },
    neon: { background: '#0d0221', accent: '#00f0ff', foreground: '#ff2a6d', base: '#3d1a78' },
    foret: { background: '#0c120c', accent: '#a7c957', foreground: '#f2e8cf', base: '#386641' },
    minuit: { background: '#070b1a', accent: '#ffd166', foreground: '#e8e8ff', base: '#1f2a5a' },
    'aurore-boreale': {
        background: '#06141b',
        accent: '#4fffb0',
        foreground: '#b388ff',
        base: '#12384a',
    },
    ardoise: { background: '#1e2124', accent: '#ff6b35', foreground: '#f7f7f2', base: '#4a5359' },
    braise: { background: '#1a0b06', accent: '#ff4d00', foreground: '#ffb347', base: '#6b1d0e' },
    cuivre: { background: '#1b1512', accent: '#d97c3a', foreground: '#f2d0a9', base: '#6e4630' },
    cerise: { background: '#2a0a12', accent: '#ff4f79', foreground: '#ffd6e0', base: '#7a1f3d' },
    jade: { background: '#0d1f1a', accent: '#00a878', foreground: '#d8f3dc', base: '#2d6a4f' },
    olive: { background: '#2b2d1f', accent: '#c9b458', foreground: '#f1ead2', base: '#5f6b3a' },
    tempete: { background: '#22303c', accent: '#e0e1dd', foreground: '#778da9', base: '#415a77' },
    vinyle: { background: '#121212', accent: '#e63946', foreground: '#f1faee', base: '#457b9d' },
    cyberpunk: { background: '#0b0014', accent: '#f706cf', foreground: '#00f5d4', base: '#3a0ca3' },
    'desert-nocturne': {
        background: '#1d1a2f',
        accent: '#f4a259',
        foreground: '#f6e8ea',
        base: '#5c4d7d',
    },
    glacier: { background: '#eef5f9', accent: '#2b6cb0', foreground: '#90cdf4', base: '#cbd9e6' },
    lavande: { background: '#f3effa', accent: '#7c4dff', foreground: '#b39ddb', base: '#e1d5f5' },
    sable: { background: '#f4ead5', accent: '#c1440e', foreground: '#e09f3e', base: '#9e8a6c' },
    terracotta: {
        background: '#e9d8c4',
        accent: '#b5502f',
        foreground: '#3e5641',
        base: '#d9a066',
    },
    menthe: { background: '#e8f6ef', accent: '#ff6f59', foreground: '#254441', base: '#43aa8b' },
    corail: { background: '#fff1ec', accent: '#ff5a5f', foreground: '#087e8b', base: '#ffc9b9' },
    kraft: { background: '#c9a97c', accent: '#2b2118', foreground: '#7a1f1f', base: '#e8d5b0' },
    pastel: { background: '#fdf6f0', accent: '#f4a6a6', foreground: '#a0c4ff', base: '#caffbf' },
    pop: { background: '#ffde00', accent: '#ff006e', foreground: '#3a86ff', base: '#111111' },
    mediterranee: {
        background: '#f6f1e7',
        accent: '#0b5394',
        foreground: '#e07a1f',
        base: '#6fa8dc',
    },
    sakura: { background: '#fff5f7', accent: '#e75480', foreground: '#6d6875', base: '#ffc8dd' },
    agrume: { background: '#fff8e7', accent: '#ff7f11', foreground: '#2b9348', base: '#ffbc42' },
    monochrome: {
        background: '#f5f5f5',
        accent: '#111111',
        foreground: '#555555',
        base: '#bbbbbb',
    },
    abysse: { background: '#020c1b', accent: '#00d4ff', foreground: '#7f5af0', base: '#0b2545' },
    volcan: { background: '#160b0b', accent: '#ff3d00', foreground: '#ffb300', base: '#4a1010' },
    synthwave: { background: '#1a0933', accent: '#ff2a6d', foreground: '#05d9e8', base: '#7b2cbf' },
    emeraude: { background: '#04150f', accent: '#2ee59d', foreground: '#e9ffdb', base: '#0f5132' },
    polaire: { background: '#0b1320', accent: '#9be7ff', foreground: '#c5a3ff', base: '#24395a' },
    'papier-japon': {
        background: '#f4efe6',
        accent: '#c0392b',
        foreground: '#2c2c2c',
        base: '#d9cbb2',
    },
    lagon: { background: '#e6fbf7', accent: '#ff7a59', foreground: '#00a6a6', base: '#9ad5ca' },
    peche: { background: '#fff0e5', accent: '#ff7f50', foreground: '#5b4b8a', base: '#ffd3b6' },
    nordique: { background: '#eceff4', accent: '#bf616a', foreground: '#5e81ac', base: '#a3be8c' },
    retro: { background: '#f2e8cf', accent: '#e76f51', foreground: '#264653', base: '#e9c46a' },
};

/** Ton d'une palette d'après la luminance de son fond : 'dark' ou 'light'. */
export function paletteTone(palette) {
    const hex = (palette?.background ?? '#000000').replace('#', '');
    const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? 'dark' : 'light';
}

// Ancres d'origine, en coordonnées normalisées ; une ancre multiple est tirée au sort
export const ORIGIN_ANCHORS = {
    center: [[0.5, 0.5]],
    thirds: [
        [1 / 3, 1 / 3],
        [2 / 3, 1 / 3],
        [1 / 3, 2 / 3],
        [2 / 3, 2 / 3],
    ],
    golden: [
        [0.382, 0.382],
        [0.618, 0.382],
        [0.382, 0.618],
        [0.618, 0.618],
    ],
    corner: [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
    ],
    edge: [
        [0.5, 0],
        [1, 0.5],
        [0.5, 1],
        [0, 0.5],
    ],
};

export const COLOR_ROLES = ['background', 'accent', 'foreground', 'base'];
export const LINE_CAPS = ['butt', 'round', 'square'];
export const GRADIENT_TYPES = ['linear', 'radial'];

// ---------------------------------------------------------------------------
// COULEURS
// ---------------------------------------------------------------------------

/**
 * Couleur CSS → [r, g, b, a] (r, g, b de 0 à 255, a de 0 à 1), ou null si le format
 * n'est pas reconnu. Formats : #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), hsl(), hsla().
 */
export function parseColor(str) {
    if (typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    const hex = s.match(/^#([0-9a-f]{3,8})$/);
    if (hex) {
        let h = hex[1];
        if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
        if (h.length !== 6 && h.length !== 8) return null;
        const n = [0, 2, 4, 6].map(i => parseInt(h.slice(i, i + 2), 16));
        return [n[0], n[1], n[2], h.length === 8 ? n[3] / 255 : 1];
    }
    const fn = s.match(/^(rgb|hsl)a?\(([^)]*)\)$/);
    if (!fn) return null;
    const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const num = (p, scale) => (p.endsWith('%') ? (parseFloat(p) / 100) * scale : Number(p));
    const alpha = parts[3] === undefined ? 1 : num(parts[3], 1);
    let rgb;
    if (fn[1] === 'rgb') {
        rgb = parts.slice(0, 3).map(p => num(p, 255));
    } else {
        const h = (((parseFloat(parts[0]) % 360) + 360) % 360) / 30;
        const sat = num(parts[1], 1),
            light = num(parts[2], 1);
        if (!parts[1].endsWith('%') || !parts[2].endsWith('%')) return null;
        const a = sat * Math.min(light, 1 - light);
        const f = k => {
            const t = (k + h) % 12;
            return (light - a * Math.max(-1, Math.min(t - 3, 9 - t, 1))) * 255;
        };
        rgb = [f(0), f(8), f(4)];
    }
    if (![...rgb, alpha].every(Number.isFinite)) return null;
    return [...rgb.map(v => Math.max(0, Math.min(255, v))), clamp01(alpha)];
}

const formatColor = ([r, g, b, a]) =>
    `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;

/**
 * Assombrit (amount < 0) ou éclaircit (amount > 0) une couleur : mélange vers le noir ou
 * le blanc, de 0 à 1. Une couleur non reconnue est rendue telle quelle.
 */
export function shadeColor(color, amount) {
    const c = parseColor(color);
    if (!c || !amount) return color;
    const t = Math.max(-1, Math.min(1, amount));
    const mix = v => (t < 0 ? v * (1 + t) : v + (255 - v) * t);
    return formatColor([mix(c[0]), mix(c[1]), mix(c[2]), c[3]]);
}

/** Multiplie l'opacité d'une couleur (0-1). Une couleur non reconnue est rendue telle quelle. */
export function withOpacity(color, opacity) {
    const c = parseColor(color);
    if (!c) return color;
    return formatColor([c[0], c[1], c[2], c[3] * clamp01(opacity)]);
}

export class EngineV2 {
    // -----------------------------------------------------------------------
    // CALQUES
    // -----------------------------------------------------------------------

    /**
     * @param seed  graine du document : chaque calque dérive la sienne, `${seed}:${id}`.
     * @returns {{ requested: number, drawn: number }} formes demandées par les calques présents,
     *   et formes dessinées (moins que demandé si l'image dépasse LIMITS.shapes)
     */
    static drawLayers(canvas, seed, layers = [], settings = {}) {
        const stats = { requested: 0, drawn: 0 };
        if (!Array.isArray(layers) || layers.length === 0) return stats;
        const ctx = canvas.getContext('2d');
        const { width, height } = canvas;
        const baseSeed = String(seed ?? '');
        const S = createStreams(baseSeed);

        if (settings.clear ?? true) ctx.clearRect(0, 0, width, height);

        // Plafond de coût (engine/limits.js) : les calques au-delà du 50e ne sont pas dessinés
        layers.slice(0, LIMITS.layers).forEach((layer, i) => {
            if (!layer) return;
            const key = layer.id ?? `layer-${i + 1}`;
            const pick = (param, name) => resolveChoice(param, S('layer', `${key}.${name}`));

            // Présence probabiliste (0-100) : seuls les calques supérieurs peuvent être omis
            if (i > 0) {
                const presence = pick(layer.presence, 'presence') ?? 100;
                if (S('layer', `${key}.presence-roll`)() * 100 >= presence) return;
            }

            // seedFrom : reprendre la graine d'un autre calque (mêmes formes, ex. repérage décalé)
            const layerSeed = `${baseSeed}:${layer.seedFrom ?? key}`;
            const off = env.createCanvas(width, height);
            // Plafond de coût : les calques se partagent LIMITS.shapes formes, dans l'ordre
            const drawn = this.draw(off, layerSeed, layer, {
                ctx: off.getContext('2d'),
                skipBackground: i > 0,
                skipBgTexture: i > 0,
                skipId: true,
                maxShapes: LIMITS.shapes - stats.drawn,
            });
            stats.requested += drawn?.requested ?? 0;
            stats.drawn += drawn?.drawn ?? 0;

            ctx.save();
            ctx.globalAlpha = clamp01(pick(layer.layerOpacity, 'opacity') ?? 1);
            ctx.globalCompositeOperation = pick(layer.compositeOperation, 'blend') || 'source-over';
            ctx.drawImage(off, 0, 0);
            ctx.restore();
        });

        if (settings.id) drawDebugId(ctx, settings.id, width, height);
        return stats;
    }

    // -----------------------------------------------------------------------
    // CALQUE UNIQUE
    // -----------------------------------------------------------------------

    /**
     * renderOptions.maxShapes : formes à dessiner au plus (LIMITS.shapes par défaut).
     * @returns {{ requested: number, drawn: number }} formes demandées (densité × 5) et dessinées
     */
    static draw(canvas, seed, options = {}, renderOptions = {}) {
        const ctx = renderOptions.ctx || canvas.getContext('2d');
        const { width, height } = canvas;
        const S = createStreams(seed);
        const pick = (param, name) => resolveChoice(param, S('opt', name));

        // --- Résolution des options (un flux par option) ---
        // Plafond de coût : une densité non finie prend le défaut, une densité trop forte le plafond
        const density = capNumber(Number(pick(options.density, 'density') ?? 5), LIMITS.density, 5);
        const gridCols = Math.max(1, Math.round(pick(options.gridCols, 'gridCols') ?? 6));
        const gridRows = Math.max(1, Math.round(pick(options.gridRows, 'gridRows') ?? 6));
        const palette = this._resolvePalette(pick(options.palette, 'palette'));
        const baseHue = pick(options.baseHue, 'baseHue') ?? S('opt', 'baseHue.auto')() * 360;
        const colors = {
            background:
                pick(options.backgroundColor, 'backgroundColor') ?? palette.background ?? '#0a0a0c',
            accent:
                pick(options.accentColor, 'accentColor') ??
                palette.accent ??
                `hsl(${baseHue}, 70%, 60%)`,
            foreground:
                pick(options.foregroundColor, 'foregroundColor') ??
                palette.foreground ??
                `hsl(${(baseHue + 40) % 360}, 50%, 80%)`,
            base:
                pick(options.baseColor, 'baseColor') ?? palette.base ?? `hsl(${baseHue}, 30%, 40%)`,
        };
        const colorRef = v => (COLOR_ROLES.includes(v) ? colors[v] : v);

        const rotationMode = pick(options.rotationMode, 'rotationMode') || 'random';
        const fixedAngles = options.rotationAngles || [0, 90];
        const layout = pick(options.layoutModes ?? { random: 100 }, 'layout');
        const transform = this._resolveTransform(options.layoutTransform, pick, S, width, height);
        const shapes = this._resolveShapes(options.shapes, pick);
        const styleProbs = this._resolveFields(
            { outline: 20, fill: 80, shadow: 10, opacity: 20, ...options.styleProbabilities },
            pick,
            'styleProbabilities'
        );
        const styles = this._resolveFields(options.styles || {}, pick, 'styles');
        const sizeMult = this._resolveFields(
            { small: 0.5, medium: 1.0, large: 1.5, ...options.sizeMultipliers },
            pick,
            'sizeMultipliers'
        );
        const lineWidth = pick(options.lineWidth, 'lineWidth') ?? 1;
        const shadowColor = pick(options.shadowColor, 'shadowColor') ?? 'rgba(0,0,0,0.5)';
        const layerFill = colorRef(pick(options.layerFill, 'layerFill'));
        const sizeField = this._prepareSizeField(options.sizeField, pick, S, width, height);
        // Options ajoutées après coup : chacune a son propre flux et n'agit que si elle est
        // renseignée (aucun appel de dessin en plus pour un document qui ne s'en sert pas)
        const gridJitter = pick(options.gridJitter, 'gridJitter');
        const lineDash = this._resolveDash(options.lineDash, pick);
        const lineCap = pick(options.lineCap, 'lineCap');
        const outlineColor = colorRef(pick(options.outlineColor, 'outlineColor'));
        const outlineShade = pick(options.outlineShade, 'outlineShade') ?? 0;
        const customOutline = outlineColor != null || outlineShade !== 0;
        const shadowBlur = pick(options.shadowBlur, 'shadowBlur') ?? 15;
        const shadowOffset = this._resolveOffset(options.shadowOffset, pick);
        // outlineShadow: false : le contour d'une forme remplie ne projette pas d'ombre (sinon
        // son ombre tombe aussi sur le remplissage, et la forme paraît creusée)
        const outlineShadow = pick(options.outlineShadow, 'outlineShadow') ?? true;
        // Les dimensions sont exprimées pour une hauteur de référence (REFERENCE_SIZE px) :
        // une même image garde ses proportions quelle que soit la taille du canvas.
        const unit = Math.min(width, height) / REFERENCE_SIZE;

        if (renderOptions.clear ?? true) ctx.clearRect(0, 0, width, height);
        ctx.save();

        // --- Fond ---
        if (!(renderOptions.skipBackground ?? false)) {
            ctx.fillStyle = colors.background;
            ctx.fillRect(0, 0, width, height);
        }
        if (layerFill) {
            ctx.fillStyle = layerFill;
            ctx.fillRect(0, 0, width, height);
        }
        if (options.layerGradient) {
            const gradient = this._layerGradient(ctx, options.layerGradient, pick, {
                colorRef,
                origin: transform.origin,
                width,
                height,
                unit,
            });
            if (gradient) {
                ctx.fillStyle = gradient;
                ctx.fillRect(0, 0, width, height);
            }
        }
        const tex = env.texEngine?.ready ? env.texEngine : null;
        if (!(renderOptions.skipBgTexture ?? false) && options.bgTexture && tex) {
            const {
                type = 'paper',
                variant = 0,
                opacity = 0.1,
                blend = 'multiply',
            } = options.bgTexture;
            ctx.save();
            ctx.globalAlpha = opacity;
            ctx.globalCompositeOperation = blend;
            ctx.fillStyle = tex.getPattern(ctx, type, variant);
            ctx.fillRect(0, 0, width, height);
            ctx.restore();
        }
        const texPattern =
            options.texture && tex
                ? tex.getPattern(ctx, options.texture.type ?? 'paper', options.texture.variant ?? 0)
                : null;
        const fillTexture = () => this._applyShapeTexture(ctx, texPattern, options.texture);

        // --- Formes ---
        const count = Math.max(0, Math.round(density * 5));
        // Plafond de coût : la disposition garde `count` (une grille ne change pas), le dessin
        // s'arrête à `drawn` ; un calque coupé montre une partie des mêmes formes
        const asked = Number(renderOptions.maxShapes ?? LIMITS.shapes);
        const budget = Number.isNaN(asked) ? LIMITS.shapes : Math.max(0, asked);
        const drawn = Math.min(count, LIMITS.shapes, Math.floor(budget));
        const position = this._prepareLayout(layout, S, width, height, {
            gridCols,
            gridRows,
            gridJitter,
        });
        ctx.lineWidth = lineWidth * unit;
        if (lineDash) ctx.setLineDash(lineDash.map(d => d * unit));
        if (lineCap) ctx.lineCap = lineCap;

        for (let i = 0; i < drawn; i++) {
            const shapeType = this._pickWeightedShape(shapes, S('type', i));
            if (!shapeType) continue;
            const cfg = shapes[shapeType];
            const pos = transform.apply(position(i, count, S('pos', i)));
            const sm =
                (sizeMult[this._pickWeightedSize(cfg, S('size', i))] ?? sizeMult.medium) *
                sizeField(pos) *
                unit;
            const rotation =
                this._rotation(rotationMode, fixedAngles, S('rot', i)) + transform.rotation;

            const fill = colors[this._resolveColorType(cfg, S('color', i))];
            ctx.fillStyle = fill;
            ctx.strokeStyle = ctx.fillStyle;
            const outline = customOutline ? shadeColor(outlineColor ?? fill, outlineShade) : null;

            // Tirages de style à consommation fixe : forcer un style ne décale pas les autres
            const rs = S('style', i);
            const u = [rs(), rs(), rs(), rs(), rs()];
            const doOpacity = styles.opacity ?? u[0] < styleProbs.opacity / 100;
            const doFill = styles.fill ?? u[2] < styleProbs.fill / 100;
            const doOutline = styles.outline ?? u[3] < styleProbs.outline / 100;
            const doShadow = styles.shadow ?? u[4] < styleProbs.shadow / 100;
            ctx.globalAlpha = doOpacity ? 0.2 + u[1] * 0.6 : 1.0;
            if (doShadow) {
                // "fill" : l'ombre (ou la lueur, sans décalage) prend la couleur de la forme
                ctx.shadowColor = shadowColor === 'fill' ? fill : colorRef(shadowColor);
                ctx.shadowBlur = shadowBlur * unit;
                ctx.shadowOffsetX = shadowOffset.x * unit;
                ctx.shadowOffsetY = shadowOffset.y * unit;
            } else {
                ctx.shadowBlur = 0;
                ctx.shadowOffsetX = 0;
                ctx.shadowOffsetY = 0;
            }

            this._drawShape(ctx, shapeType, pos, rotation, sm, S('geom', i), {
                doFill,
                doOutline,
                fillTexture,
                unit,
                jitter: cfg.jitter ?? 1,
                outline,
                outlineShadow,
            });
        }
        ctx.restore();

        if (options.id && !renderOptions.skipId) drawDebugId(ctx, options.id, width, height);
        return { requested: count, drawn };
    }

    // -----------------------------------------------------------------------
    // GÉOMÉTRIE DES FORMES
    // -----------------------------------------------------------------------

    static _drawShape(
        ctx,
        shapeType,
        pos,
        rotation,
        sm,
        g,
        { doFill, doOutline, fillTexture, unit, jitter, outline, outlineShadow = true }
    ) {
        // jitter (0-1) : part aléatoire des dimensions ; 0 = toutes les formes à la taille moyenne.
        // À jitter = 1, size() rend exactement g() (calcul exact en virgule flottante).
        const size = () => 0.5 + (g() - 0.5) * jitter;
        // Contour d'une forme pleine ; outline : couleur propre au contour (outlineColor/Shade)
        const strokeOutline = () => {
            if (outline) ctx.strokeStyle = outline;
            ctx.stroke();
        };
        const paint = () => {
            if (doFill) {
                ctx.fill();
                fillTexture();
            }
            if (!doOutline) return;
            // outlineShadow: false : seul le remplissage projette l'ombre ; le contour se pose
            // dessus sans ombre (il reçoit celle des formes posées après lui). Un contour seul,
            // sans remplissage, garde la sienne.
            if (doFill && !outlineShadow) {
                ctx.save();
                ctx.shadowBlur = 0;
                ctx.shadowOffsetX = 0;
                ctx.shadowOffsetY = 0;
                strokeOutline();
                ctx.restore();
            } else strokeOutline();
        };
        const strokeOnly = () => {
            if (doOutline || doFill) ctx.stroke();
        };

        switch (shapeType) {
            case 'lines': {
                // jitter 0 : longueur fixe de 100 px de référence × multiplicateur de taille
                const len = (size() * 100 + 50) * sm;
                ctx.beginPath();
                ctx.moveTo(pos.x, pos.y);
                ctx.lineTo(pos.x + Math.cos(rotation) * len, pos.y + Math.sin(rotation) * len);
                strokeOnly();
                break;
            }
            case 'circles': {
                ctx.beginPath();
                ctx.arc(pos.x, pos.y, (size() * 30 + 10) * sm, 0, TAU);
                paint();
                break;
            }
            case 'discs': {
                ctx.beginPath();
                ctx.arc(pos.x, pos.y, (size() * 30 + 10) * sm, 0, TAU);
                ctx.fill();
                fillTexture();
                break;
            }
            case 'polygons': {
                const sides = 3 + Math.floor(g() * 4);
                const r = (size() * 40 + 20) * sm;
                ctx.beginPath();
                for (let s = 0; s < sides; s++) {
                    const a = rotation + (s / sides) * TAU;
                    const px = pos.x + Math.cos(a) * r,
                        py = pos.y + Math.sin(a) * r;
                    if (s === 0) ctx.moveTo(px, py);
                    else ctx.lineTo(px, py);
                }
                ctx.closePath();
                paint();
                break;
            }
            case 'curves': {
                ctx.beginPath();
                ctx.moveTo(pos.x, pos.y);
                ctx.quadraticCurveTo(
                    pos.x + (g() - 0.5) * 200 * sm,
                    pos.y + (g() - 0.5) * 200 * sm,
                    pos.x + (g() - 0.5) * 300 * sm,
                    pos.y + (g() - 0.5) * 300 * sm
                );
                strokeOnly();
                break;
            }
            case 'rectangles': {
                const w = (size() * 60 + 20) * sm,
                    h = (size() * 60 + 20) * sm;
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation);
                ctx.beginPath();
                ctx.rect(-w / 2, -h / 2, w, h);
                paint();
                ctx.restore();
                break;
            }
            case 'grids': {
                const side = (size() * 80 + 40) * sm;
                const steps = 3 + Math.floor(g() * 3);
                const step = side / steps;
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation);
                ctx.beginPath();
                for (let k = 0; k <= steps; k++) {
                    ctx.moveTo(-side / 2 + k * step, -side / 2);
                    ctx.lineTo(-side / 2 + k * step, side / 2);
                    ctx.moveTo(-side / 2, -side / 2 + k * step);
                    ctx.lineTo(side / 2, -side / 2 + k * step);
                }
                strokeOnly();
                ctx.restore();
                break;
            }
            case 'blob': {
                const n = 8 + Math.floor(g() * 6);
                const baseR = g() * 84 * sm + 10 * unit;
                const freq = 2 + Math.floor(g() * 3);
                const amp = 0.15 + g() * 0.25;
                const phase = g() * TAU;
                const pts = [];
                for (let s = 0; s < n; s++) {
                    const a = (s / n) * TAU;
                    const r = baseR * (1 + amp * Math.sin(freq * a + phase));
                    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
                }
                const tension = 0.35;
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation);
                ctx.beginPath();
                ctx.moveTo(pts[0].x, pts[0].y);
                for (let s = 0; s < n; s++) {
                    const p0 = pts[(s - 1 + n) % n],
                        p1 = pts[s],
                        p2 = pts[(s + 1) % n],
                        p3 = pts[(s + 2) % n];
                    ctx.bezierCurveTo(
                        p1.x + ((p2.x - p0.x) * tension) / 3,
                        p1.y + ((p2.y - p0.y) * tension) / 3,
                        p2.x - ((p3.x - p1.x) * tension) / 3,
                        p2.y - ((p3.y - p1.y) * tension) / 3,
                        p2.x,
                        p2.y
                    );
                }
                ctx.closePath();
                paint();
                ctx.restore();
                break;
            }
            case 'fractalTree': {
                const angle = 0.3 + g() * 0.35;
                const lenMult = 0.62 + g() * 0.12;
                const depth = 5 + Math.floor(g() * 3);
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation - Math.PI / 2);
                this._drawBranch(ctx, 40 * sm, lenMult, angle, depth);
                ctx.restore();
                break;
            }
            case 'spiralArc': {
                const loops = 2 + g() * 3;
                const radius = (g() * 30 + 20) * sm;
                const dir = g() < 0.5 ? 1 : -1;
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation);
                ctx.beginPath();
                for (let a = 0; a < TAU * loops; a += 0.1) {
                    const r = (a / TAU) * radius;
                    ctx.lineTo(Math.cos(a * dir) * r, Math.sin(a * dir) * r);
                }
                strokeOnly();
                ctx.restore();
                break;
            }
            case 'rhythmicDots': {
                // jitter 0 : 10 points espacés de 20 px de référence × multiplicateur de taille
                const dotCount = 5 + Math.floor(size() * 10);
                const spacing = (10 + size() * 20) * sm;
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation);
                for (let d = 0; d < dotCount; d++) {
                    ctx.beginPath();
                    ctx.arc(d * spacing, 0, 2 * sm, 0, TAU);
                    ctx.fill();
                    fillTexture();
                }
                ctx.restore();
                break;
            }
            case 'orbitSystem': {
                const mainR = (20 + g() * 30) * sm;
                const orbits = 2 + Math.floor(g() * 4);
                ctx.save();
                ctx.translate(pos.x, pos.y);
                ctx.rotate(rotation);
                ctx.beginPath();
                ctx.arc(0, 0, mainR, 0, TAU);
                if (doOutline) strokeOutline();
                for (let o = 0; o < orbits; o++) {
                    const a = (o / orbits) * TAU + g();
                    const dist = mainR + (10 + g() * 20) * sm;
                    ctx.beginPath();
                    ctx.arc(Math.cos(a) * dist, Math.sin(a) * dist, 4 * sm, 0, TAU);
                    ctx.fill();
                    fillTexture();
                }
                ctx.restore();
                break;
            }
        }
    }

    static _drawBranch(ctx, len, lenMult, angle, depth) {
        if (depth === 0) return;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(len, 0);
        ctx.stroke();
        for (const side of [angle, -angle]) {
            ctx.save();
            ctx.translate(len, 0);
            ctx.rotate(side);
            this._drawBranch(ctx, len * lenMult, lenMult, angle, depth - 1);
            ctx.restore();
        }
    }

    static _applyShapeTexture(ctx, texPattern, texture = {}) {
        if (!texPattern) return;
        ctx.save();
        ctx.globalAlpha = texture.opacity ?? 0.12;
        ctx.globalCompositeOperation = texture.blend ?? 'overlay';
        ctx.fillStyle = texPattern;
        ctx.fill();
        ctx.restore();
    }

    // -----------------------------------------------------------------------
    // DISPOSITION
    // -----------------------------------------------------------------------

    /** Retourne pos(index, total, rng) en pixels, avant layoutTransform. */
    static _prepareLayout(mode, S, width, height, { gridCols, gridRows, gridJitter }) {
        const m = Math.min(width, height);
        const cx = width / 2,
            cy = height / 2;
        // gridJitter (0-1) : déplacement aléatoire d'un nœud de grille, en part de la case.
        // Sans gridJitter, le point est rendu tel quel (aucun tirage).
        const shake = (p, r, w, h) => {
            if (!gridJitter) return p;
            const dx = (r() - 0.5) * w * gridJitter;
            const dy = (r() - 0.5) * h * gridJitter;
            return { x: p.x + dx, y: p.y + dy };
        };
        switch (mode) {
            case 'swarm-small': {
                const tr = S('layout', 'swarm');
                const f1 = 2 + tr() * 2,
                    p1 = tr() * 10,
                    f2 = 4 + tr() * 3,
                    p2 = tr() * 10;
                return (i, n, r) => {
                    const a = r() * TAU;
                    const noise = 0.5 * Math.sin(a * f1 + p1) + 0.3 * Math.sin(a * f2 + p2);
                    const rr = Math.sqrt(r()) * m * 0.35 * (1 + 0.4 * noise);
                    return { x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr };
                };
            }
            case 'phyllotaxy':
                return (i, n) => {
                    const a = i * 137.508 * (Math.PI / 180);
                    const r = ((m * 0.45) / Math.sqrt(n)) * Math.sqrt(i);
                    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
                };
            case 'golden-ratio': {
                const phi = (1 + Math.sqrt(5)) / 2.1;
                const b = Math.log(phi) / (Math.PI / 0.9);
                const turns = 2.4;
                const maxAngle = turns * Math.PI * 2.5;
                return (i, n) => {
                    const a = (i / n) * Math.PI * 5 * turns;
                    const r = m * 0.45 * (Math.exp(b * a) / Math.exp(b * maxAngle));
                    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
                };
            }
            case 'orthogonal-grid':
                return (i, n, r) => {
                    const cellW = width / gridCols,
                        cellH = height / gridRows;
                    const p = {
                        x: cellW * ((i % gridCols) + 0.5),
                        y: cellH * ((Math.floor(i / gridCols) % gridRows) + 0.5),
                    };
                    return shake(p, r, cellW, cellH);
                };
            case 'loose-grid': {
                const j = gridJitter ?? 0.5;
                return (i, n, r) => {
                    const rows = gridRows || Math.ceil(n / gridCols);
                    const gw = width / (gridCols + 1),
                        gh = height / (rows + 1);
                    return {
                        x: gw * ((i % gridCols) + 1) + (r() - 0.5) * gw * j,
                        y: gh * ((Math.floor(i / gridCols) % rows) + 1) + (r() - 0.5) * gh * j,
                    };
                };
            }
            case 'staggered-grid':
                // Quinconce : les rangées paires à un quart de case du bord gauche,
                // les impaires décalées d'une demi-case
                return (i, n, r) => {
                    const cellW = width / gridCols,
                        cellH = height / gridRows;
                    const row = Math.floor(i / gridCols) % gridRows;
                    const p = {
                        x: cellW * ((i % gridCols) + 0.25 + (row % 2) * 0.5),
                        y: cellH * (row + 0.5),
                    };
                    return shake(p, r, cellW, cellH);
                };
            case 'hex-grid':
                // Hexagonale : écart horizontal = largeur / gridCols, rangées espacées de
                // √3/2 de cet écart et centrées ; chaque nœud est à égale distance de ses six voisins
                return (i, n, r) => {
                    const s = width / gridCols,
                        rowH = (s * Math.sqrt(3)) / 2;
                    const row = Math.floor(i / gridCols) % gridRows;
                    const p = {
                        x: s * ((i % gridCols) + 0.25 + (row % 2) * 0.5),
                        y: cy + (row - (gridRows - 1) / 2) * rowH,
                    };
                    return shake(p, r, s, rowH);
                };
            case 'corner-arc':
                return (i, n) => {
                    const a = (i / n) * Math.PI * 0.5;
                    const r = width * 0.2 + (i / n) * (width * 0.6);
                    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
                };
            case 'curve-track': {
                const tr = S('layout', 'track');
                const pts = Array.from({ length: 5 }, (_, k) => ({
                    x: width * (0.1 + k * 0.2),
                    y: height * (0.1 + tr() * 0.8),
                }));
                const all = [
                    { x: pts[0].x - (pts[1].x - pts[0].x), y: pts[0].y },
                    ...pts,
                    { x: pts[4].x + (pts[4].x - pts[3].x), y: pts[4].y },
                ];
                const cr = (v0, v1, v2, v3, t) =>
                    0.5 *
                    (2 * v1 +
                        (-v0 + v2) * t +
                        (2 * v0 - 5 * v1 + 4 * v2 - v3) * t * t +
                        (-v0 + 3 * v1 - 3 * v2 + v3) * t * t * t);
                return (i, n) => {
                    const seg = pts.length - 1;
                    const scaled = (i / n) * seg;
                    const idx = Math.max(0, Math.min(seg - 1, Math.floor(scaled)));
                    const t = scaled - Math.floor(scaled);
                    const [p0, p1, p2, p3] = all.slice(idx, idx + 4);
                    return { x: cr(p0.x, p1.x, p2.x, p3.x, t), y: cr(p0.y, p1.y, p2.y, p3.y, t) };
                };
            }
            case 'spiral-layout':
                return (i, n) => {
                    const progress = i / n;
                    const a = progress * TAU * 8;
                    const r = m * 1.2 * Math.pow(progress, 0.7);
                    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
                };
            case 'euclidean-layout':
                return (i, n) => ({ x: width * (i / n), y: height * (i / n) });
            default:
                return (i, n, r) => ({ x: r() * width, y: r() * height });
        }
    }

    /**
     * layoutTransform : { origin, rotation (degrés), scale }
     *   origin = 'center' | 'thirds' | 'golden' | 'corner' | 'edge' (ou choix pondéré de ces noms)
     *          | { x, y } en coordonnées normalisées (chacun pouvant être une plage)
     * La disposition est calculée autour du centre du canvas puis déplacée sur l'origine.
     */
    static _resolveTransform(spec = {}, pick, S, width, height) {
        let ox = 0.5,
            oy = 0.5;
        // {x, y} est une coordonnée, pas un tirage pondéré entre "x" et "y"
        const isPoint =
            spec.origin &&
            typeof spec.origin === 'object' &&
            !Array.isArray(spec.origin) &&
            ('x' in spec.origin || 'y' in spec.origin);
        const origin = isPoint ? spec.origin : pick(spec.origin, 'transform.origin');
        if (typeof origin === 'string') {
            // Object.hasOwn : un nom hérité (« constructor ») n'est pas une ancre
            const anchors = Object.hasOwn(ORIGIN_ANCHORS, origin)
                ? ORIGIN_ANCHORS[origin]
                : ORIGIN_ANCHORS.center;
            [ox, oy] = anchors[Math.floor(S('opt', 'transform.anchor')() * anchors.length)];
        } else if (origin && typeof origin === 'object') {
            ox = pick(origin.x, 'transform.origin.x') ?? 0.5;
            oy = pick(origin.y, 'transform.origin.y') ?? 0.5;
        }
        const rotation = ((pick(spec.rotation, 'transform.rotation') ?? 0) * Math.PI) / 180;
        const scale = pick(spec.scale, 'transform.scale') ?? 1;
        const cos = Math.cos(rotation),
            sin = Math.sin(rotation);
        const cx = width / 2,
            cy = height / 2;
        const tx = ox * width,
            ty = oy * height;
        return {
            rotation,
            origin: { x: tx, y: ty }, // en pixels (centre d'un layerGradient "origin")
            apply: p => {
                const dx = (p.x - cx) * scale,
                    dy = (p.y - cy) * scale;
                return { x: tx + dx * cos - dy * sin, y: ty + dx * sin + dy * cos };
            },
        };
    }

    /**
     * sizeField : module la taille des formes selon leur position (trames, dégradés de ton).
     *   { type: 'linear' | 'radial' | 'noise', min = 0.2, max = 1.2, invert = false,
     *     angle (linear, degrés), center {x,y} (radial, normalisé), scale (noise, fréquence) }
     * Retourne pos → facteur multiplicatif (1 si aucun champ).
     */
    static _prepareSizeField(spec, pick, S, width, height) {
        if (!spec) return () => 1;
        const { center, ...rest } = spec; // center {x,y} est une coordonnée, pas un tirage pondéré
        const f = this._resolveFields(rest, pick, 'sizeField');
        const min = f.min ?? 0.2,
            max = f.max ?? 1.2;
        let field;
        if (f.type === 'radial') {
            const cx = pick(center?.x, 'sizeField.center.x') ?? 0.5;
            const cy = pick(center?.y, 'sizeField.center.y') ?? 0.5;
            field = (u, v) => 1 - Math.min(1, Math.hypot(u - cx, v - cy) / Math.SQRT1_2);
        } else if (f.type === 'noise') {
            // Plafond de coût : la grille du bruit a (freq + 1)² nœuds
            const freq = Math.max(
                1,
                Math.round(capNumber(Number(f.scale ?? 3), LIMITS.noiseScale, 3))
            );
            const rnd = S('field', 'noise');
            const grid = Array.from({ length: (freq + 1) * (freq + 1) }, () => rnd());
            const at = (ix, iy) =>
                grid[
                    Math.max(0, Math.min(freq, iy)) * (freq + 1) + Math.max(0, Math.min(freq, ix))
                ];
            const smooth = t => t * t * (3 - 2 * t);
            field = (u, v) => {
                const x = Math.max(0, Math.min(1, u)) * freq,
                    y = Math.max(0, Math.min(1, v)) * freq;
                const ix = Math.floor(x),
                    iy = Math.floor(y);
                const fx = smooth(x - ix),
                    fy = smooth(y - iy);
                const top = at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx;
                const bottom = at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx;
                return top * (1 - fy) + bottom * fy;
            };
        } else {
            const a = ((f.angle ?? 0) * Math.PI) / 180;
            const cos = Math.cos(a),
                sin = Math.sin(a);
            const half = (Math.abs(cos) + Math.abs(sin)) / 2;
            field = (u, v) =>
                Math.max(0, Math.min(1, ((u - 0.5) * cos + (v - 0.5) * sin) / (2 * half) + 0.5));
        }
        return pos => {
            const t = field(pos.x / width, pos.y / height);
            return min + (max - min) * (f.invert ? 1 - t : t);
        };
    }

    /**
     * layerGradient : dégradé peint sur tout le calque, après layerFill, avant les formes.
     *   { type: 'linear' | 'radial',
     *     angle (linear, degrés : 0 = gauche → droite, 90 = haut → bas ; défaut 90),
     *     center (radial) : { x, y } normalisé ou 'origin' (origine de la disposition du calque),
     *     radius (radial, px de référence ; défaut : jusqu'au coin le plus éloigné),
     *     stops: [ { at (0-1), color (rôle ou couleur), opacity (0-1, défaut 1) }, … ] }
     * Retourne le CanvasGradient, ou null si la spécification est inutilisable.
     */
    static _layerGradient(ctx, spec, pick, { colorRef, origin, width, height, unit }) {
        const g = pick(spec, 'layerGradient');
        if (!g || typeof g !== 'object' || !Array.isArray(g.stops) || g.stops.length === 0)
            return null;
        const type = pick(g.type, 'layerGradient.type') ?? 'linear';
        let gradient;
        if (type === 'radial') {
            let cx = origin.x,
                cy = origin.y;
            if (g.center !== 'origin') {
                cx = (pick(g.center?.x, 'layerGradient.center.x') ?? 0.5) * width;
                cy = (pick(g.center?.y, 'layerGradient.center.y') ?? 0.5) * height;
            }
            const radius = pick(g.radius, 'layerGradient.radius');
            const far = Math.max(
                ...[
                    [0, 0],
                    [width, 0],
                    [0, height],
                    [width, height],
                ].map(([x, y]) => Math.hypot(x - cx, y - cy))
            );
            const r = radius == null ? far : Math.max(0, radius) * unit;
            gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        } else {
            // Comme en CSS : la ligne du dégradé passe par le centre et touche les coins
            const a = ((pick(g.angle, 'layerGradient.angle') ?? 90) * Math.PI) / 180;
            const cos = Math.cos(a),
                sin = Math.sin(a);
            const half = (Math.abs(cos) * width + Math.abs(sin) * height) / 2;
            const cx = width / 2,
                cy = height / 2;
            gradient = ctx.createLinearGradient(
                cx - cos * half,
                cy - sin * half,
                cx + cos * half,
                cy + sin * half
            );
        }
        // Plafond de coût : les arrêts au-delà du 64e sont ignorés
        g.stops.slice(0, LIMITS.gradientStops).forEach((stop, i) => {
            if (!stop || typeof stop !== 'object') return;
            const at = clamp01(pick(stop.at, `layerGradient.stops.${i}.at`) ?? 0);
            const color = colorRef(pick(stop.color, `layerGradient.stops.${i}.color`) ?? 'accent');
            const opacity = pick(stop.opacity, `layerGradient.stops.${i}.opacity`) ?? 1;
            try {
                gradient.addColorStop(at, opacity === 1 ? color : withOpacity(color, opacity));
            } catch {
                /* couleur non reconnue par le canvas : arrêt ignoré (le validateur la signale) */
            }
        });
        return gradient;
    }

    // -----------------------------------------------------------------------
    // RÉSOLUTION
    // -----------------------------------------------------------------------

    /**
     * lineDash : une liste de nombres est le motif lui-même (trait, espace…, en px de
     * référence), pas un tirage entre ces nombres. Une liste de motifs, ou une liste
     * pondérée, est un choix. Retourne null pour un trait plein.
     */
    static _resolveDash(spec, pick) {
        const isPattern = v => Array.isArray(v) && v.every(n => typeof n === 'number');
        const dash = isPattern(spec) ? spec : pick(spec, 'lineDash');
        // Un nombre non fini rend le motif inutilisable (le canvas ignore alors setLineDash)
        if (!isPattern(dash) || !dash.some(n => n > 0) || dash.some(n => !(n >= 0 && n < Infinity)))
            return null;
        // Plafond de coût : le motif est coupé après 64 nombres
        return dash.length > LIMITS.lineDash ? dash.slice(0, LIMITS.lineDash) : dash;
    }

    /** shadowOffset : nombre (même décalage en x et en y) ou { x, y }, en px de référence. */
    static _resolveOffset(spec, pick) {
        if (
            spec &&
            typeof spec === 'object' &&
            !Array.isArray(spec) &&
            ('x' in spec || 'y' in spec)
        )
            return {
                x: pick(spec.x, 'shadowOffset.x') ?? 0,
                y: pick(spec.y, 'shadowOffset.y') ?? 0,
            };
        const d = pick(spec, 'shadowOffset') ?? 5;
        return { x: d, y: d };
    }

    static _resolvePalette(p) {
        if (!p) return {};
        if (typeof p === 'string') return Object.hasOwn(PALETTES, p) ? PALETTES[p] : {};
        return p;
    }

    static _resolveFields(obj, pick, prefix) {
        const out = {};
        for (const [k, v] of Object.entries(obj)) out[k] = pick(v, `${prefix}.${k}`);
        return out;
    }

    /** Formes : choix global possible, puis chaque champ de chaque forme peut être un choix. */
    static _resolveShapes(param, pick) {
        const provided = pick(param, 'shapes');
        if (!provided || Object.keys(provided).length === 0) return structuredClone(SHAPE_DEFAULTS);
        const merged = {};
        for (const [key, val] of Object.entries(provided)) {
            const fields = this._resolveFields(val, pick, `shapes.${key}`);
            // Une forme citée est active sauf mention contraire
            const defaults = Object.hasOwn(SHAPE_DEFAULTS, key) ? SHAPE_DEFAULTS[key] : null;
            merged[key] = { ...(defaults || SHAPE_FALLBACK), enabled: true, ...fields };
        }
        return merged;
    }

    static _rotation(mode, fixedAngles, r) {
        if (mode === 'random') return r() * TAU;
        if (mode === 'straight') return (Math.floor(r() * 4) * Math.PI) / 2;
        if (mode === 'fixed')
            return (fixedAngles[Math.floor(r() * fixedAngles.length)] * Math.PI) / 180;
        return 0;
    }

    static _pickWeightedShape(shapes, rng) {
        const enabled = Object.keys(shapes)
            .filter(s => shapes[s].enabled)
            .sort(); // indépendant de l'ordre du JSON
        if (enabled.length === 0) return null;
        const total = enabled.reduce((acc, s) => acc + Math.max(0, shapes[s].usage || 0), 0);
        if (total === 0) return enabled[Math.floor(rng() * enabled.length)];
        let r = rng() * total;
        for (const s of enabled) {
            r -= Math.max(0, shapes[s].usage || 0);
            if (r < 0) return s;
        }
        return enabled[enabled.length - 1];
    }

    static _pickWeightedSize(config, rng) {
        const sizes = {
            small: config.sizeSmall ?? 33,
            medium: config.sizeMedium ?? 34,
            large: config.sizeLarge ?? 33,
        };
        const total = sizes.small + sizes.medium + sizes.large;
        if (total <= 0) return 'medium';
        let r = rng() * total;
        for (const [k, v] of Object.entries(sizes)) {
            r -= v;
            if (r < 0) return k;
        }
        return 'medium';
    }

    static _resolveColorType(config, rng) {
        const pAcc = config.accentUsage ?? 30,
            pFore = config.foregroundUsage ?? 30;
        const r = rng() * 100;
        if (r < pAcc) return 'accent';
        if (r < pAcc + pFore) return 'foreground';
        return 'base';
    }
}

function clamp01(v) {
    return Math.max(0, Math.min(1, Number(v)));
}
