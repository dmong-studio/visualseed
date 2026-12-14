/**
 * VisualSeed.js
 * Façade publique du moteur génératif déterministe (seed → image).
 *
 * Versionnage : un document peut porter un champ `engineVersion`, la version du
 * moteur qui le dessine. Il n'existe aujourd'hui qu'une version (2) ; le champ
 * permettra à un futur moteur de coexister sans changer les images existantes.
 * Absent → version courante. Les documents enregistrés écrivent
 * `engineVersion: VisualSeed.ENGINE_VERSION` pour rester stables.
 */

import { TextureEngine } from './TextureEngine.js';
import { env } from './engine/env.js';
import { renderLayersSVG } from './engine/svg.js';
import {
    EngineV2,
    SHAPE_DEFAULTS,
    LAYOUT_MODES,
    PALETTES,
    ORIGIN_ANCHORS,
    ROTATION_MODES,
    COLOR_ROLES,
    LINE_CAPS,
    GRADIENT_TYPES,
    paletteTone,
    parseColor,
} from './engine/v2.js';

const ENGINES = { 2: EngineV2 };

export class VisualSeed {
    static ENGINE_VERSION = 2;

    // Référentiels uniques consommés par le Labo et le validateur des générateurs
    static SHAPE_TYPES = Object.keys(SHAPE_DEFAULTS);
    static LAYOUT_MODES = LAYOUT_MODES;
    static ROTATION_MODES = ROTATION_MODES;
    static BLEND_MODES = [
        'source-over',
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
        'lighter',
        // Composition plutôt que fusion : le calque ne se dessine que sur ce qui est déjà
        // peint (plis sur des feuilles), ou derrière (fond posé en dernier)
        'source-atop',
        'destination-over',
    ];
    static PALETTES = PALETTES;
    static paletteTone = paletteTone;
    static ORIGIN_ANCHORS = ORIGIN_ANCHORS;
    static COLOR_ROLES = COLOR_ROLES;
    static LINE_CAPS = LINE_CAPS;
    static GRADIENT_TYPES = GRADIENT_TYPES;
    /** Couleur CSS → [r, g, b, a], ou null si le format n'est pas reconnu (#hex, rgb(), hsl()). */
    static parseColor = parseColor;

    /** Inscrit l'`id` du document sur l'image (désactivé par défaut). */
    static get showDebug() {
        return env.showDebug;
    }
    static set showDebug(v) {
        env.showDebug = v;
    }

    /** Fabrique de canvas hors écran (utile hors navigateur). */
    static set createCanvas(fn) {
        env.createCanvas = fn;
    }

    static async initTextures() {
        if (!env.texEngine) {
            env.texEngine = new TextureEngine(256, 256);
            await env.texEngine.pregenerate();
        }
    }

    static engineFor(version) {
        const v = version ?? this.ENGINE_VERSION;
        // Object.hasOwn : « constructor » ou « toString » ne sont pas des versions
        if (Object.hasOwn(ENGINES, v)) return ENGINES[v];
        console.warn(
            `[VisualSeed] engineVersion ${v} inconnue, utilisation de la v${this.ENGINE_VERSION}.`
        );
        return ENGINES[this.ENGINE_VERSION];
    }

    /**
     * Point d'entrée recommandé : accepte un document à calques
     * ({ engineVersion, layers, id? }) ou un jeu d'options simple (un seul calque).
     * Retourne { requested, drawn } : formes demandées et dessinées (plafond LIMITS.shapes).
     */
    static render(canvas, seed, doc = {}) {
        const engine = this.engineFor(doc.engineVersion ?? doc.layers?.[0]?.engineVersion);
        // Un calque seul passe aussi par la composition (opacité, fusion)
        const layers = Array.isArray(doc.layers) ? doc.layers : [doc];
        return engine.drawLayers(canvas, seed, layers, { id: doc.id });
    }

    /**
     * Même image que render, en SVG : rend une chaîne. Les formes sont exactement celles du
     * PNG ; chaque calque est un groupe nommé par son identifiant (calque Inkscape), avec son
     * opacité et son mode de fusion. Aucun canvas n'est créé : marche aussi sous Node.
     * options : width, height (1200×750 par défaut), title (<title> et role="img"),
     *           textures (true par défaut : les motifs chargés par initTextures sont écrits
     *           en PNG dans le fichier ; false : fichier entièrement vectoriel).
     */
    static renderSVG(seed, doc = {}, options = {}) {
        const engine = this.engineFor(doc.engineVersion ?? doc.layers?.[0]?.engineVersion);
        const layers = Array.isArray(doc.layers) ? doc.layers : [doc];
        return renderLayersSVG(engine, seed, layers, { id: doc.id }, options).svg;
    }

    static draw(canvas, seed, options = {}, renderOptions = {}) {
        return this.engineFor(options.engineVersion).draw(canvas, seed, options, renderOptions);
    }

    static drawLayers(canvas, seed, layers = [], settings = {}) {
        const version = settings.engineVersion ?? layers?.[0]?.engineVersion;
        return this.engineFor(version).drawLayers(canvas, seed, layers, settings);
    }
}
