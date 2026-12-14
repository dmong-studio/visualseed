/**
 * lab-generator.js — Panneau « Générateur » du Labo.
 *
 * Le générateur est édité « par l'exemple » :
 *  - en mode BASE, l'image du Labo est la base du générateur (toutes les images en héritent) ;
 *  - en mode VALEUR (ex. palette = nuit), l'image du Labo est la base + la variante :
 *    chaque modification est enregistrée comme différence (patch) avec la base ;
 *  - en mode LIBRE, rien n'est enregistré ;
 *  - dans la vue COMBINAISON, l'image est celle de la galerie : une valeur choisie par axe
 *    (ou tirée par la graine), plusieurs axes à la fois. Rien ne s'y retouche (une retouche
 *    ne saurait à quelle valeur s'appliquer) ; c'est là que se compose la vitrine, qui
 *    enregistre exactement l'image affichée (lab-combination.js).
 * Les axes continus écrivent leur valeur dans un champ d'un calque (targets).
 * Le brouillon est conservé dans le navigateur (localStorage) et ouvert par index.html?draft.
 *
 * Langues : les textes du panneau suivent la langue de l'interface (le panneau est
 * redessiné à chaque changement). Les textes écrits dans le générateur par le Labo
 * (titre par défaut, noms d'axes et de valeurs des recettes) prennent la langue de
 * l'interface au moment où ils sont créés, puis restent tels quels : ce sont des textes
 * d'auteur, dans la langue du générateur (`lang`), marqués comme tels quand elle diffère.
 * Les champs du panneau montrent les originaux ; le bandeau, le statut et l'aperçu de l'axe
 * montrent la traduction de l'auteur quand elle existe dans la langue de l'interface.
 * Le bouton « Traductions EN · n/m » ouvre la fenêtre où l'auteur saisit ces traductions
 * (blocs i18n), dans la langue qui n'est pas celle du générateur.
 *
 * RÈGLE DE SÉCURITÉ (faille F1 du 20 novembre 2026) : le panneau
 * est construit par des gabarits (innerHTML). AUCUNE valeur n'y est insérée sans esc() — ni un
 * texte, ni un nombre, ni une clé, ni un identifiant venu du générateur, du brouillon ou d'un
 * champ : le générateur ouvert peut venir d'un tiers, et le brouillon peut être écrit par toute
 * page de la même origine. Seuls échappent à esc() les index internes (0, 1, 2…) et les textes
 * déjà échappés (T(), _authorHtml, _shownHtml, _textHtml, _valueHtml, traductions …Html dont
 * les paramètres sont échappés). Les fenêtres (lab-dialog.js) posent leurs textes par nœuds
 * texte. La politique de sécurité du contenu des pages (script-src 'self') empêche en plus un
 * attribut on… injecté de s'exécuter, mais elle ne dispense pas de cette règle.
 */

import { VisualSeed } from './VisualSeed.js';
import {
    diffOptions,
    mergePatch,
    toPatchForm,
    validateGenerator,
    axisSamples,
    axisBaseValue,
    applyAxisValue,
    isPaletteAxis,
    generatorText,
    translatableTexts,
    translationProgress,
    translationLocales,
    translationOf,
    setTranslation,
    readUntrustedJson,
    isUnsafeKey,
} from './generator.js';
import { DRAFT_KEY, saveDraft, paletteName, readDraft } from './generator-view.js';
import { t, getLocale } from './i18n.js';
import { AxisPreview } from './lab-axis-preview.js';
import { focusKey } from './lab-history.js';
import { showDialog, announce, fill, h, setFieldError } from './lab-dialog.js';
import {
    cleanCombination,
    combinationChoices,
    combinationLayers,
    drawnValues,
} from './lab-combination.js';

/**
 * Copie du brouillon prise juste après l'avoir ouvert ou démarré (une fois réécrit par le
 * Labo) : tant que le brouillon lui est identique, il n'a pas de retouche à perdre.
 */
const OPENED_KEY = 'visualseed:draft-opened';
const storage = {
    get(key) {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch {
            /* stockage indisponible */
        }
    },
};

/**
 * Propriété propre d'un objet, sinon undefined (comme dans generator.js, faille R1) : une
 * valeur d'axe nommée « constructor » ou « toString » ne doit pas trouver une fonction héritée.
 */
const ownValue = (obj, key) =>
    obj !== null && typeof obj === 'object' && Object.hasOwn(obj, key) ? obj[key] : undefined;

const slug = s =>
    String(s ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
const esc = s =>
    String(s ?? '').replace(
        /[&<>"]/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
    );

// ---------------------------------------------------------------------------
// AXES PRÊTS À L'EMPLOI
// ---------------------------------------------------------------------------

/** Libellé écrit dans le générateur (langue de l'interface au moment de l'ajout). */
const created = (key, params) => t(`labGenerator.created.${key}`, params);
/** Nom de valeur écrit dans le générateur : traduction, réduite à un identifiant. */
const valueName = key => slug(t(key));

/**
 * Les patches fusionnent en profondeur : pour REMPLACER un objet (layoutModes, sizeField…),
 * on met à null les clés concurrentes.
 */
const replacing = (value, otherKeys) => ({
    ...Object.fromEntries(otherKeys.filter(k => !(k in value)).map(k => [k, null])),
    ...value,
});
const SIZE_FIELD_KEYS = ['type', 'angle', 'center', 'scale', 'min', 'max', 'invert'];

function variantAxis(label, entries) {
    const values = {},
        patches = {};
    for (const [name, patch, weight = 10] of entries) {
        values[name] = weight;
        patches[name] = patch;
    }
    return { label, values, patches };
}

function paletteAxis(gen, label, tone) {
    const names = Object.keys(VisualSeed.PALETTES).filter(
        n => !tone || VisualSeed.paletteTone(VisualSeed.PALETTES[n]) === tone
    );
    // La palette s'applique à tous les calques ; les couleurs explicites qui la masqueraient sont retirées
    return variantAxis(
        label,
        names.map(name => [
            name,
            Object.fromEntries(
                gen.layers.map(l => [
                    l.id,
                    {
                        palette: name,
                        backgroundColor: null,
                        accentColor: null,
                        foregroundColor: null,
                    },
                ])
            ),
        ])
    );
}

/** Clé : identifiant de la recette ; `label` : clé de son nom dans labGenerator.recipes. */
const RECIPES = {
    'palette-toutes': {
        group: 'image',
        label: 'paletteAll',
        build: gen => paletteAxis(gen, created('palette')),
    },
    'palette-sombres': {
        group: 'image',
        label: 'paletteDark',
        build: gen => paletteAxis(gen, created('palette'), 'dark'),
    },
    'palette-claires': {
        group: 'image',
        label: 'paletteLight',
        build: gen => paletteAxis(gen, created('palette'), 'light'),
    },
    densite: {
        group: 'image',
        label: 'density',
        build: gen => {
            const base = gen.layers[0];
            const d = Number(base.density) || 10;
            return {
                label: created('density'),
                range: {
                    min: Math.max(1, Math.round(d * 0.5)),
                    max: Math.round(d * 1.8) + 1,
                    step: 1,
                },
                samples: 5,
                targets: [{ layer: base.id, path: 'density' }],
            };
        },
    },
    disposition: {
        group: 'image',
        label: 'layout',
        build: gen =>
            variantAxis(
                created('layout'),
                [
                    ['grid', 'orthogonal-grid'],
                    ['loose', 'loose-grid'],
                    ['random', 'random'],
                    ['swarm', 'swarm-small'],
                    ['spiral', 'spiral-layout'],
                    ['phyllotaxy', 'phyllotaxy'],
                ].map(([name, mode]) => [
                    valueName(`labGenerator.recipeValues.layout.${name}`),
                    {
                        [gen.layers[0].id]: {
                            layoutModes: replacing({ [mode]: 100 }, VisualSeed.LAYOUT_MODES),
                        },
                    },
                ])
            ),
    },
    inclinaison: {
        group: 'image',
        label: 'tilt',
        build: gen =>
            variantAxis(
                created('tilt'),
                [
                    [0, 1, 40],
                    [15, 1.3],
                    [30, 1.5],
                    [45, 1.65],
                ].map(([deg, scale, w]) => [
                    String(deg),
                    Object.fromEntries(
                        gen.layers.map(l => [l.id, { layoutTransform: { rotation: deg, scale } }])
                    ),
                    w ?? 20,
                ])
            ),
    },
    origine: {
        group: 'image',
        label: 'origin',
        build: gen =>
            variantAxis(
                created('origin'),
                Object.keys(VisualSeed.ORIGIN_ANCHORS).map(o => [
                    valueName(`params.anchors.${o}`),
                    { [gen.layers[0].id]: { layoutTransform: { origin: o } } },
                ])
            ),
    },
    respiration: {
        group: 'image',
        label: 'breathing',
        build: gen =>
            variantAxis(
                created('breathing'),
                [
                    ['uniform', null],
                    [
                        'halo',
                        {
                            type: 'radial',
                            center: { x: { min: 0.3, max: 0.7 }, y: { min: 0.3, max: 0.7 } },
                            min: 0.1,
                            max: 1.3,
                        },
                    ],
                    ['wave', { type: 'linear', angle: { min: 0, max: 360 }, min: 0.1, max: 1.3 }],
                    ['cloud', { type: 'noise', scale: 3, min: 0.08, max: 1.35 }],
                ].map(([name, field]) => [
                    valueName(`labGenerator.recipeValues.breathing.${name}`),
                    {
                        [gen.layers[0].id]: {
                            sizeField: field && replacing(field, SIZE_FIELD_KEYS),
                        },
                    },
                ])
            ),
    },
    'texture-fond': {
        group: 'image',
        label: 'bgTexture',
        build: gen =>
            variantAxis(
                created('texture'),
                ['none', 'paper', 'wood', 'marble', 'metal', 'organic', 'liquid'].map(type => [
                    valueName(`params.textures.${type}`),
                    {
                        [gen.layers[0].id]: {
                            bgTexture: type !== 'none' && {
                                type,
                                variant: 0,
                                opacity: 0.18,
                                blend: 'multiply',
                            },
                        },
                    },
                ])
            ),
    },
    'presence-calque': {
        group: 'layer',
        label: 'layerPresence',
        needsOverlay: true,
        build: (gen, layerId) =>
            variantAxis(created('layerPresence', { layer: layerId }), [
                [
                    valueName('labGenerator.recipeValues.presence.with'),
                    { [layerId]: { presence: 100 } },
                    60,
                ],
                [
                    valueName('labGenerator.recipeValues.presence.without'),
                    { [layerId]: { presence: 0 } },
                    40,
                ],
            ]),
    },
    'fusion-calque': {
        group: 'layer',
        label: 'layerBlend',
        needsOverlay: true,
        build: (gen, layerId) =>
            variantAxis(
                created('layerBlend', { layer: layerId }),
                ['source-over', 'multiply', 'screen', 'overlay', 'soft-light', 'difference'].map(
                    mode => [
                        valueName(`params.blends.${mode}`),
                        { [layerId]: { compositeOperation: mode } },
                    ]
                )
            ),
    },
    'opacite-calque': {
        group: 'layer',
        label: 'layerOpacity',
        needsOverlay: true,
        build: (gen, layerId) => ({
            label: created('layerOpacity', { layer: layerId }),
            range: { min: 0.2, max: 1, step: 0.05 },
            samples: 5,
            targets: [{ layer: layerId, path: 'layerOpacity' }],
        }),
    },
};

/**
 * Actions du panneau qui modifient le générateur : chacune est un pas d'historique. Rouvrir
 * une image de la vitrine aussi : la graine change.
 */
const STEP_ACTIONS = new Set([
    'add-axis',
    'add-range-axis',
    'add-recipe',
    'remove-axis',
    'add-value',
    'remove-value',
    'add-showcase',
    'replace-showcase',
    'remove-showcase',
    'open-showcase',
]);

const recipeLabel = recipe =>
    t(`labGenerator.recipes.${recipe.label}`, {
        count: Object.keys(VisualSeed.PALETTES).length,
    });

/** Champs qu'un axe continu peut régler : chemin dans le calque, clé de son nom. */
const RANGE_FIELDS = [
    ['density', 'density'],
    ['layerOpacity', 'layerOpacity'],
    ['presence', 'presence'],
    ['lineWidth', 'lineWidth'],
    ['gridCols', 'gridCols'],
    ['gridRows', 'gridRows'],
    ['baseHue', 'baseHue'],
    ['layoutTransform.rotation', 'layoutRotation'],
    ['layoutTransform.scale', 'layoutScale'],
    ['layoutTransform.origin.x', 'originX'],
    ['layoutTransform.origin.y', 'originY'],
    ['sizeMultipliers.small', 'sizeSmall'],
    ['sizeMultipliers.medium', 'sizeMedium'],
    ['sizeMultipliers.large', 'sizeLarge'],
    ['sizeField.min', 'sizeFieldMin'],
    ['sizeField.max', 'sizeFieldMax'],
    ['sizeField.angle', 'sizeFieldAngle'],
];

export class GeneratorPanel {
    constructor(lab) {
        this.lab = lab;
        this.gen = null;
        this.mode = { type: 'base' };
        // Dernière combinaison vue ({ axe: valeur | null }, null = tirée par la graine) :
        // reprise quand on revient à la vue « Combinaison » après avoir retouché une valeur
        this.combination = null;
        this.warnings = []; // [{ key, params }] : traduits à l'affichage
        this.notice = null; // { key, params }
        // Erreur de saisie affichée sous son champ : { field, axis?, key, params }
        this.fieldError = null;
        this._lastValidation = undefined; // statut de validation déjà annoncé
        this.published = [];
        this.root = document.getElementById('gen-body');
        // Les champs du panneau ne concernent pas le calque actif : on isole leurs événements
        for (const type of ['input', 'change']) {
            this.root.addEventListener(type, e => {
                e.stopPropagation();
                this._onEdit(e);
            });
        }
        this.root.addEventListener('click', e => this._onClick(e));
        window.addEventListener('localechange', () => this._renderKeepingInput());
        // Fenêtre « Traductions » (hors de la barre latérale : ses champs ne touchent pas au calque)
        this.dialog = document.getElementById('gen-translations');
        if (this.dialog) {
            for (const type of ['input', 'change'])
                this.dialog.addEventListener(type, e => this._onTranslationInput(e));
            this.dialog.addEventListener('click', e => {
                if (e.target.closest('[data-tr-close]')) this._closeTranslations();
            });
            // Échap : l'événement cancel arrive tout de suite (close, lui, attend le rendu suivant)
            this.dialog.addEventListener('cancel', () => this._closeTranslations());
            this.dialog.addEventListener('close', () => this._onTranslationsClosed());
        }
        this.preview = new AxisPreview(this);
        this.render();
        this._loadPublishedList();
    }

    // -----------------------------------------------------------------------
    // CYCLE DE VIE
    // -----------------------------------------------------------------------

    /** « Démarrer depuis l'image actuelle » : un brouillon retouché est remplacé après accord. */
    async start(opener = null) {
        if (!(await this._confirmReplaceDraft({ opener }))) return;
        const doc = this.lab.getDocument();
        const layers = doc.layers.map((l, i) => ({
            ...l,
            id: l.id ?? (i === 0 ? t('lab.layers.baseId') : t('lab.layers.newId', { n: i + 1 })),
        }));
        const presetId = document.getElementById('p-id')?.value.trim();
        this.gen = {
            id: slug(presetId) || slug(created('title')),
            title: presetId || created('title'),
            description: '',
            lang: getLocale(),
            engineVersion: 2,
            axes: {},
            layers,
            showcase: [],
        };
        this.combination = null;
        this._resetMessages();
        this._edit({ type: 'base' });
        this.lab.history?.reset();
        this._markOpened();
    }

    /**
     * Ouvre une galerie publiée (menu « Ouvrir », ou lab.html?generator=x). Introuvable : message
     * sous le menu, annoncé. Un brouillon retouché n'est remplacé qu'après accord.
     */
    async openPublished(id, opener = null) {
        let gen = null;
        try {
            const res = await fetch(`generators/${encodeURIComponent(id)}.json`, {
                cache: 'no-store',
            });
            if (res.ok) gen = await res.json();
        } catch {
            gen = null;
        }
        if (!gen) {
            this.fieldError = { field: 'published', key: 'gallery.notFound', params: { id } };
            this.render();
            announce(t('gallery.notFound', { id }));
            if (opener) this.root.querySelector('[data-field="published"]')?.focus();
            return;
        }
        const title = { text: gen.title ?? id, lang: this._otherLang(gen.lang) };
        if (!(await this._confirmReplaceDraft({ opener, title }))) return;
        this.open(toPatchForm(gen));
        this._markOpened();
    }

    /**
     * Reprend le brouillon, lu comme une donnée non fiable (axe A3 : toute page de la même
     * origine peut l'écrire). Trop gros, illisible, mal formé ou au-delà des plafonds de coût :
     * fenêtre « Brouillon refusé » avec la raison ; le brouillon reste dans le stockage.
     */
    openDraft(opener = null) {
        let gen;
        try {
            gen = readDraft();
        } catch (e) {
            if (!e.i18nKey) throw e;
            const T = (key, params) => t(`labGenerator.draftRefused.${key}`, params);
            showDialog({
                title: T('title'),
                content: [h('p', {}, T('reason', e.i18nParams)), h('p', {}, T('kept'))],
                actions: [{ label: T('close'), value: 'close', primary: true }],
                opener,
            });
            announce(T('title'));
            return;
        }
        if (gen) this.open(gen);
    }

    open(gen) {
        // Un générateur à placeholders ($axis) est converti en base + patches, éditable ici
        this.gen = JSON.stringify(gen).includes('"$axis"') ? toPatchForm(gen) : gen;
        this.gen.showcase ??= [];
        this.gen.axes ??= {};
        this.gen.lang ??= getLocale(); // brouillon antérieur au champ lang
        const idEl = document.getElementById('p-id');
        if (idEl) idEl.value = this.gen.id;
        this.combination = null;
        this._resetMessages();
        this._edit({ type: 'base' });
        // Ouvrir ou fermer un générateur remet l'historique à zéro
        this.lab.history?.reset();
    }

    /**
     * Fermer : confirmé dans une fenêtre (l'historique est vidé). Le focus va ensuite sur
     * « Reprendre le brouillon ».
     */
    async close(opener = null) {
        if (!this.gen) return;
        const T = (key, params) => t(`labGenerator.closeDialog.${key}`, params);
        const choice = await showDialog({
            title: fill(T('title'), { title: this._shownText(['title']) }),
            content: [h('p', {}, T('draftKept')), h('p', {}, T('historyCleared'))],
            actions: [
                { label: T('keep'), value: 'keep', focus: true },
                { label: T('confirm'), value: 'close', primary: true },
            ],
            opener,
        });
        if (choice !== 'close') return;
        this.gen = null;
        this.mode = { type: 'base' };
        this.combination = null;
        this._resetMessages();
        this.render();
        this.lab.history?.reset();
        (
            this.root.querySelector('[data-action="open-draft"]') ??
            this.root.querySelector('[data-action="start"]')
        )?.focus();
        announce(T('closed'));
    }

    // -----------------------------------------------------------------------
    // BROUILLON ET MESSAGES
    // -----------------------------------------------------------------------

    /** Messages liés au générateur ouvert (erreur de saisie, annonce de validation) remis à zéro. */
    _resetMessages() {
        this.fieldError = null;
        this._lastValidation = undefined;
    }

    /** Copie du brouillon tel qu'ouvert (après réécriture par le Labo) : il n'a pas de retouche. */
    _markOpened() {
        if (!this.gen) return;
        this.lab.flushRedraw?.();
        const json = JSON.stringify(this.gen);
        saveDraft(this.gen);
        storage.set(OPENED_KEY, json);
    }

    /**
     * Brouillon qui serait perdu : présent et retouché depuis son ouverture (ou d'origine
     * inconnue, antérieure à cette copie). null sinon.
     */
    _draftAtRisk() {
        const raw = storage.get(DRAFT_KEY);
        if (!raw || raw === storage.get(OPENED_KEY)) return null;
        // Un brouillon refusé (trop gros, illisible) est quand même à confirmer avant d'être
        // remplacé : la fenêtre le nomme « ? »
        return readUntrustedJson(raw).value ?? {};
    }

    /**
     * Avant de remplacer le brouillon (démarrer, ouvrir une galerie) : fenêtre de confirmation
     * s'il a des retouches. `title` : galerie ouverte ({ text, lang }), absent pour « Démarrer ».
     */
    async _confirmReplaceDraft({ opener = null, title = null } = {}) {
        const draft = this._draftAtRisk();
        if (!draft) return true;
        const T = (key, params) => t(`labGenerator.replaceDraft.${key}`, params);
        const draftTitle = {
            text: String(draft.title || draft.id || '?'),
            lang: this._otherLang(typeof draft.lang === 'string' ? draft.lang : null),
        };
        const choice = await showDialog({
            title: T('title'),
            content: [
                h('p', {}, fill(T('edited'), { title: draftTitle })),
                h('p', {}, title ? fill(T('byOpen'), { title }) : T('byStart')),
            ],
            actions: [
                { label: T('keep'), value: 'keep', focus: true },
                { label: T('confirm'), value: 'replace', primary: true },
            ],
            opener,
        });
        return choice === 'replace';
    }

    /** Langue d'un texte d'auteur, si elle n'est pas celle de l'interface. */
    _otherLang(lang) {
        return lang && lang !== getLocale() ? lang : null;
    }

    /** Texte du générateur dans la langue de l'interface, pour une fenêtre ({ text, lang }). */
    _shownText(path) {
        const { text, lang } = generatorText(this.gen, path);
        return { text, lang: this._otherLang(lang) };
    }

    // -----------------------------------------------------------------------
    // SYNCHRONISATION AVEC LE LABO
    // -----------------------------------------------------------------------

    /**
     * Changement de mode demandé par l'utilisateur : enregistre d'abord l'état en cours.
     * C'est une navigation, pas une retouche : la retouche en cours devient un pas avant.
     */
    _switch(mode) {
        this.lab.history?.flush();
        this.onDocumentChanged(this.lab.getDocument());
        this._edit(mode);
    }

    /**
     * Axe continu : affiche dans le Labo la base avec cette valeur. Le champ ciblé de la
     * base prend la valeur (sans effet sur la galerie : l'axe le remplace à chaque tirage).
     * La base change : c'est un pas d'historique.
     */
    showContinuousValue(axisName, value) {
        const axis = this.gen.axes[axisName];
        this.lab.history?.begin();
        this.onDocumentChanged(this.lab.getDocument()); // enregistre d'abord le mode en cours
        applyAxisValue(this.gen, this.gen.layers, axisName, value);
        this.notice = {
            key: 'labGenerator.notice.continuous',
            params: { axis: axisName, value, min: axis.range.min, max: axis.range.max },
        };
        this._keepNotice = true;
        this._edit({ type: 'base' });
        this._keepNotice = false;
        this.lab.history?.commit();
    }

    /**
     * Charge dans le Labo la vue correspondant au mode et passe dans ce mode. D'une
     * combinaison à une autre (un menu changé), le calque actif reste le même.
     */
    _edit(mode) {
        if (!this._keepNotice) this.notice = null;
        const keepActive = this.mode?.type === 'combination' && mode.type === 'combination';
        this.mode = mode;
        if (mode.type !== 'free') {
            this.lab.loadDocument({
                engineVersion: 2,
                layers: this._viewLayers(mode),
                ...(keepActive && { activeLayerIndex: this.lab.activeLayerIndex }),
            });
        }
        this._persist();
        this.render();
    }

    _viewLayers(mode) {
        if (mode.type === 'combination') {
            // L'image de la galerie, pour la graine en cours (retenue : une autre la redessine)
            this._viewSeed = this.lab.currentSeed();
            const layers = combinationLayers(this.gen, this._viewSeed, mode.axes);
            this._viewJson = JSON.stringify(layers);
            return layers;
        }
        const layers = structuredClone(this.gen.layers);
        if (mode.type === 'value') {
            const patch = ownValue(ownValue(this.gen.axes, mode.axis)?.patches, mode.value) ?? {};
            for (const layer of layers) {
                const layerPatch = ownValue(patch, layer.id);
                if (layerPatch) mergePatch(layer, layerPatch);
            }
        }
        return layers;
    }

    /**
     * Vue « Combinaison » : l'image suit le générateur (axe ajouté ou supprimé, poids, plage :
     * le tirage change). Un axe ou une valeur disparus redeviennent tirés par la graine.
     * Rien n'est rechargé si l'image ne change pas ; le calque actif reste le même.
     */
    _syncCombination() {
        if (!this.gen || this.mode.type !== 'combination') return;
        this.mode = cleanCombination(this.gen, this.mode);
        const json = this._viewJson;
        const layers = this._viewLayers(this.mode);
        if (this._viewJson !== json) {
            this.lab.loadDocument({
                engineVersion: 2,
                layers,
                activeLayerIndex: this.lab.activeLayerIndex,
            });
        }
        this._refreshDrawnLabels();
        this._renderBadge();
    }

    /** Options « Tirée par la graine (…) » des menus de la combinaison, mises à jour sur place. */
    _refreshDrawnLabels() {
        if (!this.gen) return;
        const drawn = drawnValues(this.gen, this.lab.currentSeed());
        for (const select of this.root.querySelectorAll('select[data-field="combo"]')) {
            const option = select.querySelector('option[value=""]');
            const name = select.dataset.axis;
            if (option && name in drawn)
                option.textContent = t('labGenerator.combination.drawn', {
                    value: this._valueText(name, drawn[name]),
                });
        }
    }

    /** Appelé par le Labo après chaque rendu. */
    onDocumentChanged(doc) {
        if (!this.gen || this.mode.type === 'free') return;
        if (this.mode.type === 'combination') {
            // Rien à enregistrer. Une autre graine (champ, « Nouvelle graine ») redessine la
            // combinaison : les axes tirés par la graine changent
            if (this.lab.currentSeed() !== this._viewSeed) {
                this.lab.loadDocument({
                    engineVersion: 2,
                    layers: this._viewLayers(this.mode),
                    activeLayerIndex: this.lab.activeLayerIndex,
                });
                this._persist();
                this.render();
            }
            return;
        }
        this.warnings = [];
        if (this.mode.type === 'base') {
            this.gen.layers = doc.layers.map((l, i) => ({
                ...l,
                id: l.id ?? t('lab.layers.newId', { n: i + 1 }),
            }));
        } else {
            const { axis, value } = this.mode;
            const patch = {};
            const current = new Map(doc.layers.map(l => [l.id, l]));
            this.gen.layers.forEach((base, i) => {
                const cur = current.get(base.id);
                if (!cur) {
                    if (i === 0)
                        this.warnings.push({ key: 'labGenerator.warning.baseLayerRemoved' });
                    else patch[base.id] = { presence: 0 }; // calque retiré pour cette valeur
                    return;
                }
                const d = diffOptions(base, cur);
                if (Object.keys(d).length) patch[base.id] = d;
            });
            const added = doc.layers.filter(l => !this.gen.layers.some(b => b.id === l.id));
            if (added.length) {
                this.warnings.push({
                    key: 'labGenerator.warning.layersAdded',
                    params: {
                        count: added.length,
                        layers: added.map(l => l.id ?? '?').join(', '),
                    },
                });
            }
            const ax = this.gen.axes[axis];
            ax.patches ??= {};
            if (Object.keys(patch).length) ax.patches[value] = patch;
            else delete ax.patches[value];
            this._refreshValueLabel(axis, value);
        }
        this._persist();
        this._renderStatus();
    }

    /** Met à jour la mention « identique à la base » d'une valeur sans redessiner tout le panneau. */
    _refreshValueLabel(axis, value) {
        const btn = [...this.root.querySelectorAll('[data-action="edit-value"]')].find(
            b => b.dataset.axis === axis && b.dataset.value === String(value)
        );
        if (btn) btn.innerHTML = this._valueButtonHtml(axis, value);
    }

    _persist() {
        if (this.gen) saveDraft(this.gen);
        this._syncCombination();
        this.preview?.schedule();
    }

    // -----------------------------------------------------------------------
    // VUE « COMBINAISON »
    // -----------------------------------------------------------------------

    /**
     * Entrée dans la vue : la dernière combinaison vue, sinon la valeur de base de chaque axe
     * (default, sinon sa première valeur, comme l'anatomie de la galerie) ; en venant d'une
     * valeur, son axe prend cette valeur (on voit la retouche avec les autres axes).
     */
    _combinationEntry() {
        const memory = this.combination ?? {};
        const axes = {};
        for (const [name, axis] of Object.entries(this.gen.axes)) {
            let value = Object.hasOwn(memory, name) ? memory[name] : axisBaseValue(axis);
            if (this.mode.type === 'value' && this.mode.axis === name)
                value = this._typedValue(name, this.mode.value);
            if (value !== null && value !== undefined) axes[name] = value;
        }
        return cleanCombination(this.gen, { axes });
    }

    /** Menu d'un axe changé (ou vignette de l'aperçu cliquée) : null = tirée par la graine. */
    setCombinationValue(axis, value) {
        if (!this.gen || this.mode.type !== 'combination') return;
        const axes = { ...this.mode.axes };
        if (value === null || value === undefined) delete axes[axis];
        else axes[axis] = this._typedValue(axis, value);
        this._switch(cleanCombination(this.gen, { ...this.mode, axes }));
    }

    /** Rouvre une image de la vitrine : sa graine et ses axes (les autres, tirés par la graine). */
    _openShowcase(index) {
        const item = this.gen.showcase[index];
        if (!item) return;
        this.lab.history?.flush();
        this.onDocumentChanged(this.lab.getDocument()); // enregistre d'abord le mode en cours
        const seed = document.getElementById('p-seed');
        if (seed) seed.value = item.seed;
        this._edit(cleanCombination(this.gen, { axes: item.axes ?? {}, from: index }));
    }

    /** Image de vitrine décrite par la vue : graine, axes fixés (un axe tiré n'est pas écrit). */
    _showcaseItem(rest = { caption: '' }) {
        const axes = { ...this.mode.axes };
        return {
            seed: this.lab.currentSeed?.() ?? 'vitrine',
            ...(Object.keys(axes).length && { axes }),
            ...rest,
        };
    }

    /** Valeur d'axe en texte simple (menus) : nom traduit d'une palette, sinon telle qu'écrite. */
    _valueText(axis, value) {
        return isPaletteAxis(this.gen, axis) ? paletteName(value) : String(value);
    }

    /** Résumé du bandeau : « Palette = nuit · Origine = tirée (bord) ». */
    _combinationSummaryHtml() {
        const drawn = drawnValues(this.gen, this.lab.currentSeed());
        return Object.keys(this.gen.axes)
            .map(name => {
                const fixed = Object.hasOwn(this.mode.axes, name);
                const value = this._shownValueHtml(
                    name,
                    fixed ? this.mode.axes[name] : drawn[name]
                );
                return `${this._shownHtml(['axes', name, 'label'])} = ${
                    fixed ? value : t('labGenerator.combination.drawnShort', { value })
                }`;
            })
            .join(' · ');
    }

    // -----------------------------------------------------------------------
    // ACTIONS
    // -----------------------------------------------------------------------

    _onClick(e) {
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        // Une autre action efface l'erreur de saisie affichée (elle revient si l'action échoue)
        this._clearFieldError();
        if (!STEP_ACTIONS.has(btn.dataset.action)) return this._action(btn);
        // Retouche du générateur : un pas d'historique (aucun si l'action est refusée)
        const history = this.lab.history;
        history?.begin();
        this._action(btn);
        history?.commit();
    }

    _action(btn) {
        const { action, axis, value, index } = btn.dataset;
        const gen = this.gen;
        switch (action) {
            case 'start':
                return this.start(btn);
            case 'open-published': {
                const id = this.root.querySelector('[data-field="published"]').value;
                if (id) this.openPublished(id, btn);
                return;
            }
            case 'open-draft':
                return this.openDraft(btn);
            case 'edit-base':
                return this._switch({ type: 'base' });
            case 'edit-free':
                return this._switch({ type: 'free' });
            case 'edit-combination':
                return this._switch(this._combinationEntry());
            case 'edit-value':
                return this._switch({ type: 'value', axis, value });
            case 'add-axis': {
                const label =
                    this.root.querySelector('[data-field="new-axis-label"]').value.trim() ||
                    created('axis');
                const name = this._uniqueAxisName(slug(label) || slug(created('axis')));
                gen.axes[name] = { label, values: {}, patches: {} };
                this._persist();
                return this.render();
            }
            case 'add-range-axis': {
                const label =
                    this.root.querySelector('[data-field="new-axis-label"]').value.trim() ||
                    created('density');
                const name = this._uniqueAxisName(slug(label) || slug(created('axis')));
                gen.axes[name] = {
                    label,
                    range: { min: 3, max: 12, step: 1 },
                    samples: 5,
                    targets: [{ layer: gen.layers[0].id, path: 'density' }],
                };
                this._persist();
                return this.render();
            }
            case 'add-recipe': {
                const key = this.root.querySelector('[data-field="recipe"]').value;
                const recipe = RECIPES[key];
                if (!recipe) return;
                const layerId = this.root.querySelector('[data-field="recipe-layer"]').value;
                if (recipe.needsOverlay && layerId === gen.layers[0].id) {
                    return this._showFieldError({
                        field: 'recipe-layer',
                        key: 'labGenerator.message.recipeNeedsOverlay',
                    });
                }
                const axis = recipe.build(gen, layerId);
                gen.axes[this._uniqueAxisName(slug(axis.label) || key)] = axis;
                this._persist();
                return this.render();
            }
            case 'remove-axis': {
                // Sans confirmation : Ctrl+Z la rétablit ; une mention le rappelle, annoncée
                const label = gen.axes[axis].label ?? axis;
                delete gen.axes[axis];
                this.notice = { key: 'labGenerator.notice.axisRemoved', params: { label } };
                announce(t('labGenerator.notice.axisRemoved', { label }));
                if (this.mode.axis === axis) {
                    this._keepNotice = true;
                    this._edit({ type: 'base' });
                    this._keepNotice = false;
                    return;
                }
                this._persist();
                return this.render();
            }
            case 'add-value': {
                const input = this.root.querySelector(
                    `[data-field="new-value"][data-axis="${CSS.escape(axis)}"]`
                );
                const name =
                    slug(input.value) || `v${Object.keys(gen.axes[axis].values).length + 1}`;
                // Object.hasOwn : « toString » n'existe pas encore ; « constructor » est réservé
                if (Object.hasOwn(gen.axes[axis].values, name) || isUnsafeKey(name))
                    return this._showFieldError({
                        field: 'new-value',
                        axis,
                        key: isUnsafeKey(name)
                            ? 'labGenerator.message.valueReserved'
                            : 'labGenerator.message.valueExists',
                        params: { name },
                    });
                gen.axes[axis].values[name] = 10;
                // Depuis la vue « Combinaison », l'image affichée mêle plusieurs axes : la
                // nouvelle valeur part de la base, comme depuis la valeur d'un autre axe
                const fromOther =
                    (this.mode.type === 'value' && this.mode.axis !== axis) ||
                    this.mode.type === 'combination';
                this.notice =
                    fromOther || this.mode.type !== 'value'
                        ? { key: 'labGenerator.notice.fromBase', params: { name } }
                        : {
                              key: 'labGenerator.notice.fromValue',
                              params: { name, from: this.mode.value },
                          };
                if (fromOther) {
                    // Depuis la variante d'un autre axe : partir de la base, sans recopier cette variante
                    this._keepNotice = true;
                    this._switch({ type: 'value', axis, value: name });
                    this._keepNotice = false;
                    return;
                }
                // Sinon, la nouvelle valeur part de l'image actuelle du Labo (copie de la base ou de la valeur ouverte)
                this.mode = { type: 'value', axis, value: name };
                this.onDocumentChanged(this.lab.getDocument());
                return this.render();
            }
            case 'remove-value':
                delete gen.axes[axis].values[value];
                delete gen.axes[axis].patches?.[value];
                // Sa traduction disparaît avec elle (sinon : traduction orpheline)
                for (const locale of Object.keys(gen.axes[axis].i18n ?? {}))
                    setTranslation(gen, ['axes', axis, 'values', value], locale, '');
                if (this.mode.axis === axis && this.mode.value === value)
                    return this._edit({ type: 'base' });
                this._persist();
                return this.render();
            case 'add-showcase': {
                // Seulement dans la vue « Combinaison » (ailleurs, le bouton est désactivé et
                // son aide dit pourquoi) : l'image ajoutée est exactement l'image affichée, la
                // graine du Labo (même si le champ est vide) et les axes fixés
                if (this.mode.type !== 'combination') return;
                gen.showcase.push(this._showcaseItem());
                // L'image ajoutée devient l'image ouverte : « Remplacer » la met à jour
                this.mode = { ...this.mode, from: gen.showcase.length - 1 };
                this._persist();
                this.render();
                announce(t('labGenerator.announce.showcaseAdded', { n: gen.showcase.length }));
                return;
            }
            case 'replace-showcase': {
                const from = this.mode.from;
                const item = gen.showcase[from];
                if (this.mode.type !== 'combination' || !item) return;
                // Légende et traductions gardées
                const rest = { ...item };
                delete rest.seed;
                delete rest.axes;
                gen.showcase[from] = this._showcaseItem(rest);
                this._persist();
                this.render();
                announce(t('labGenerator.announce.showcaseReplaced', { n: from + 1 }));
                return;
            }
            case 'open-showcase':
                return this._openShowcase(Number(index));
            case 'remove-showcase': {
                const n = Number(index);
                gen.showcase.splice(n, 1);
                // L'image ouverte dans la vue « Combinaison » garde son numéro, ou n'est plus ouverte
                if (this.mode.type === 'combination' && Number.isInteger(this.mode.from)) {
                    const { from, ...mode } = this.mode;
                    this.mode = from === n ? mode : { ...mode, from: from > n ? from - 1 : from };
                }
                this._persist();
                this.render();
                announce(t('labGenerator.announce.showcaseRemoved', { n: n + 1 }));
                return;
            }
            case 'preview':
                this._persist();
                return window.open('index.html?draft=1', '_blank');
            case 'planche':
                this._persist();
                return window.open('tools/planche.html?draft=1', '_blank');
            case 'export':
                return this._download();
            case 'publish':
                return this._publish(btn);
            case 'close':
                return this.close(btn);
            case 'translations':
                return this._openTranslations(btn);
        }
    }

    _onEdit(e) {
        const el = e.target;
        const field = el.dataset.field;
        // Corriger le champ en erreur efface son message
        if (this.fieldError && this._errorField() === el) this._clearFieldError();
        if (!field || !this.gen) return;
        const gen = this.gen;
        const { axis, value, index } = el.dataset;
        // Menu de la combinaison : une navigation, pas une retouche du générateur
        if (field === 'combo') {
            if (e.type === 'change')
                this.setCombinationValue(axis, el.value === '' ? null : el.value);
            return;
        }
        const num = () => (el.value === '' ? undefined : Number(el.value));
        switch (field) {
            case 'id':
                gen.id = slug(el.value);
                break;
            case 'title':
                gen.title = el.value;
                break;
            case 'description':
                gen.description = el.value;
                break;
            case 'axis-label':
                gen.axes[axis].label = el.value;
                break;
            case 'weight':
                gen.axes[axis].values[value] = Math.max(0, num() ?? 0);
                break;
            case 'range-min':
                gen.axes[axis].range.min = num() ?? 0;
                break;
            case 'range-max':
                gen.axes[axis].range.max = num() ?? 0;
                break;
            case 'range-step': {
                const step = num();
                if (step) gen.axes[axis].range.step = step;
                else delete gen.axes[axis].range.step;
                break;
            }
            case 'samples':
                gen.axes[axis].samples = Math.max(2, num() ?? 5);
                break;
            case 'target-layer':
                gen.axes[axis].targets[0].layer = el.value;
                break;
            case 'target-path':
                gen.axes[axis].targets[0].path = el.value;
                break;
            case 'caption':
                gen.showcase[Number(index)].caption = el.value;
                break;
            default:
                return;
        }
        this._persist();
        if (e.type === 'change') this._renderStatus();
        this.lab.history?.touch();
    }

    // -----------------------------------------------------------------------
    // ERREURS DE SAISIE (sous le champ, RGAA 11.10)
    // -----------------------------------------------------------------------

    /** Champ visé par l'erreur affichée (menu « Calque visé », nouvelle valeur d'un axe…). */
    _errorField() {
        const err = this.fieldError;
        if (!err) return null;
        const axis = err.axis !== undefined ? `[data-axis="${CSS.escape(err.axis)}"]` : '';
        return this.root.querySelector(`[data-field="${err.field}"]${axis}`);
    }

    /**
     * Affiche l'erreur sous son champ : le panneau est redessiné (saisies gardées) et le focus
     * va sur le champ, décrit par le message.
     */
    _showFieldError(error) {
        this.fieldError = error;
        this._renderKeepingInput();
        this._errorField()?.focus();
    }

    /** Erreur effacée sur place (sans redessiner : la saisie continue). */
    _clearFieldError() {
        const field = this._errorField();
        if (field) {
            const box = document.getElementById(field.getAttribute('data-error-id') ?? '');
            setFieldError(field, box, '');
            box?.remove();
        }
        this.fieldError = null;
    }

    /**
     * Attributs du champ en erreur et message sous lui (HTML du panneau) : `match` décrit le
     * champ ({ field, axis? }), `id` l'identifiant du message.
     */
    _errorHtml(match, id) {
        const err = this.fieldError;
        if (
            !err ||
            err.field !== match.field ||
            (match.axis !== undefined && err.axis !== match.axis)
        )
            return { attrs: '', box: '' };
        return {
            attrs: ` aria-invalid="true" aria-describedby="${id}" data-error-id="${id}"`,
            box: `<p class="field-error" id="${id}">${esc(t(err.key, err.params ?? {}))}</p>`,
        };
    }

    _uniqueAxisName(base) {
        let name = base,
            n = 2;
        // Object.hasOwn : un nom hérité (« toString ») est libre ; un nom interdit
        // (« constructor », « prototype ») est pris comme s'il était déjà utilisé
        while (Object.hasOwn(this.gen.axes, name) || isUnsafeKey(name)) name = `${base}-${n++}`;
        return name;
    }

    /**
     * Les valeurs numériques d'axe (ex. 45) sont stockées comme nombres dans la vitrine ; celle
     * d'un axe continu est toujours un nombre (menu de la combinaison : texte).
     */
    _typedValue(axis, value) {
        const a = this.gen.axes[axis];
        if (a && a.values === undefined) return Number(value);
        return axisSamples(a).find(v => String(v) === String(value)) ?? value;
    }

    /** Télécharge le JSON du générateur ; rend le nom du fichier. */
    _download() {
        const file = `${this.gen.id || 'generateur'}.json`;
        const blob = new Blob([JSON.stringify(this.gen, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file;
        a.click();
        URL.revokeObjectURL(a.href);
        return file;
    }

    /**
     * Publier : une seule fenêtre « Publier « titre » » pour les quatre issues (points à
     * corriger, pas de serveur local, refus du serveur, publication faite).
     */
    async _publish(opener = null) {
        if (this._publishing) return;
        const T = (key, params) => t(`labGenerator.publishDialog.${key}`, params);
        const title = fill(T('title'), { title: this._shownText(['title']) });
        const close = { label: T('close'), value: 'close', primary: true, focus: true };
        const list = items =>
            h(
                'ul',
                {},
                items.map(item => h('li', {}, item))
            );
        const show = (content, actions = [close]) =>
            showDialog({ title, content, actions, opener });

        const issues = validateGenerator(this.gen);
        if (issues.length) return show([h('p', {}, T('fixBefore')), list(issues)]);

        let res;
        this._publishing = true;
        try {
            // Le serveur répond (messages et validateur) dans la langue du Labo
            res = await fetch('api/generators', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept-Language': getLocale() },
                body: JSON.stringify(this.gen),
            });
        } catch {
            res = null;
        } finally {
            this._publishing = false;
        }
        if (!res || res.status === 404 || res.status === 405 || res.status === 501) {
            const file = this._download();
            return show([
                h('p', {}, T('needsServer')),
                h('p', {}, h('code', {}, 'node tools/serve.mjs')),
                h('p', {}, T('needsServerMeanwhile')),
                h('p', { class: 'lab-dialog-done' }, T('downloaded', { file })),
            ]);
        }
        const body = await res.json().catch(() => ({}));
        if (!body.ok)
            return show([h('p', {}, T('refused')), list(body.issues ?? [res.statusText])]);
        this._loadPublishedList();
        return show(
            [
                h(
                    'p',
                    { class: 'lab-dialog-done' },
                    T(body.created ? 'publishedNew' : 'publishedUpdate', { path: body.path })
                ),
            ],
            [
                {
                    label: T('openGallery'),
                    value: 'gallery',
                    href: `index.html?gen=${encodeURIComponent(this.gen.id)}`,
                    primary: true,
                    focus: true,
                },
                { label: T('close'), value: 'close' },
            ]
        );
    }

    async _loadPublishedList() {
        try {
            this.published = await (
                await fetch('generators/index.json', { cache: 'no-store' })
            ).json();
        } catch {
            this.published = [];
        }
        if (!this.gen) this.render();
    }

    // -----------------------------------------------------------------------
    // RENDU DU PANNEAU
    // Les traductions insérées en HTML ne contiennent ni « < » ni « & » (sauf les clés
    // …Html) ; les paramètres, eux, sont échappés (esc) ou marqués (_authorHtml).
    // -----------------------------------------------------------------------

    /** Attribut lang d'un texte d'auteur, quand le générateur est dans une autre langue. */
    _langAttr() {
        const lang = this.gen?.lang;
        return lang && lang !== getLocale() ? ` lang="${esc(lang)}"` : '';
    }

    /** Texte { text, lang } inséré en HTML : échappé, et marqué de sa langue si elle diffère. */
    _textHtml({ text, lang }) {
        return lang && lang !== getLocale()
            ? `<span lang="${esc(lang)}">${esc(text)}</span>`
            : esc(text);
    }

    /** Texte d'auteur tel qu'écrit (langue du générateur), inséré en HTML. */
    _authorHtml(text) {
        return this._textHtml({ text, lang: this.gen?.lang });
    }

    /** Texte du générateur dans la langue de l'interface : traduction de l'auteur, sinon original. */
    _shownHtml(path) {
        return this._textHtml(generatorText(this.gen, path));
    }

    /** Valeur d'axe telle qu'écrite (champs du panneau) ; nom traduit pour un axe de palette. */
    _valueHtml(axis, value, palette = isPaletteAxis(this.gen, axis)) {
        return palette ? esc(paletteName(value)) : this._authorHtml(value);
    }

    /** Valeur d'axe affichée (bandeau, statut) : nom de palette, traduction de l'auteur ou original. */
    _shownValueHtml(axis, value) {
        return isPaletteAxis(this.gen, axis)
            ? esc(paletteName(value))
            : this._shownHtml(['axes', axis, 'values', value]);
    }

    _valueButtonHtml(axis, value, palette) {
        const patch = ownValue(ownValue(this.gen.axes, axis)?.patches, value);
        const same = Object.keys(patch ?? {}).length === 0;
        const note = same ? ` <small>${esc(t('labGenerator.axis.sameAsBase'))}</small>` : '';
        return `${this._valueHtml(axis, value, palette)}${note}`;
    }

    /**
     * Changement de langue, annuler / rétablir : le panneau est redessiné ; les saisies pas
     * encore validées (nom d'un nouvel axe ou d'une nouvelle valeur, recette choisie…) sont
     * conservées. Un choix de liste disparu (calque d'un état annulé) n'est pas repris.
     */
    _renderKeepingInput() {
        const kept = [...this.root.querySelectorAll('[data-keep]')].map(el => [
            el.dataset.keep,
            el.value,
        ]);
        this.render();
        for (const [key, value] of kept) {
            const el = this.root.querySelector(`[data-keep="${CSS.escape(key)}"]`);
            if (!el) continue;
            if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === value)) continue;
            el.value = value;
        }
        // Fenêtre « Traductions » ouverte : redessinée (les saisies sont déjà dans le générateur)
        if (this.dialog?.open && this.gen) {
            const focused = document.activeElement?.id;
            this._renderTranslations();
            if (focused) document.getElementById(focused)?.focus();
        }
    }

    /**
     * Panneau redessiné. Le focus reste sur le même bouton ou champ s'il existe encore (menu de
     * la combinaison, valeur ouverte, image de vitrine rouverte…).
     */
    render() {
        const active = document.activeElement;
        const kept = this.root.contains(active) ? focusKey(active) : null;
        this._renderBadge();
        this.preview?.schedule();
        // Le mode (base, valeur d'axe, libre, combinaison) décide si l'ordre des calques se
        // change, et si les réglages du calque se retouchent
        this.lab.refreshLayerOrderControls?.();
        this.lab.refreshEditLock?.();
        if (this.gen && this.mode.type === 'combination') {
            this.combination = Object.fromEntries(
                Object.keys(this.gen.axes).map(n => [
                    n,
                    Object.hasOwn(this.mode.axes, n) ? this.mode.axes[n] : null,
                ])
            );
        }
        this._renderPanel();
        if (kept !== null && !this.root.contains(document.activeElement)) {
            [...this.root.querySelectorAll('[data-action], [data-field]')]
                .find(el => focusKey(el) === kept)
                ?.focus({ preventScroll: true });
        }
    }

    _renderPanel() {
        if (!this.gen) {
            let hasDraft = false;
            try {
                hasDraft = !!localStorage.getItem(DRAFT_KEY);
            } catch {
                /* stockage indisponible */
            }
            const openError = this._errorHtml({ field: 'published' }, 'gen-open-error');
            this.root.innerHTML = `
                <p class="gen-help">${t('labGenerator.introHtml')}</p>
                <button type="button" class="btn-secondary" data-action="start">${esc(t('labGenerator.start'))}</button>
                ${hasDraft ? `<button type="button" class="btn-secondary" data-action="open-draft">${esc(t('labGenerator.resumeDraft'))}</button>` : ''}
                <div class="row" style="margin-top:8px">
                    <select data-field="published" data-keep="published" aria-label="${esc(t('labGenerator.published'))}"${openError.attrs}>
                        <option value="">${esc(t('labGenerator.publishedPlaceholder'))}</option>
                        ${this.published.map(id => `<option value="${esc(id)}">${esc(id)}</option>`).join('')}
                    </select>
                    <button type="button" class="btn-secondary" data-action="open-published">${esc(t('labGenerator.open'))}</button>
                </div>
                ${openError.box}`;
            return;
        }

        const gen = this.gen;
        const lang = this._langAttr();
        const T = (key, params) => esc(t(key, params));
        const layerOptions = sel =>
            gen.layers
                .map(
                    l =>
                        `<option value="${esc(l.id)}" ${l.id === sel ? 'selected' : ''}>${esc(l.id)}</option>`
                )
                .join('');
        const axisHead = (name, axis, i, badge) => `
                    <div class="gen-axis-head">
                        <input type="text" id="gen-axis-${i}" data-field="axis-label" data-axis="${esc(name)}" value="${esc(axis.label)}" aria-label="${T('labGenerator.axis.name')}"${lang}>
                        <span class="gen-badge">${T(badge)}</span>
                        <button type="button" class="gen-x" data-action="remove-axis" data-axis="${esc(name)}" aria-label="${T('labGenerator.axis.remove', { label: axis.label ?? name })}" title="${T('labGenerator.axis.remove', { label: axis.label ?? name })}">×</button>
                    </div>`;
        const axes = Object.entries(gen.axes)
            .map(([name, axis], i) => {
                if (axis.range !== undefined) {
                    const tg = axis.targets?.[0] ?? { layer: gen.layers[0].id, path: 'density' };
                    const rangeField = (field, key, value, attrs = 'step="any"') => `
                        <div>
                            <label for="gen-axis-${i}-${field}">${T(key)}</label>
                            <input type="number" id="gen-axis-${i}-${field}" ${attrs} data-field="${field}" data-axis="${esc(name)}" value="${esc(value)}">
                        </div>`;
                    return `
                <div class="gen-axis" role="group" aria-labelledby="gen-axis-${i}">${axisHead(name, axis, i, 'labGenerator.axis.continuous')}
                    <div class="row">
                        <select data-field="target-layer" data-axis="${esc(name)}" aria-label="${T('labGenerator.axis.targetLayer')}">${layerOptions(tg.layer)}</select>
                        <select data-field="target-path" data-axis="${esc(name)}" aria-label="${T('labGenerator.axis.targetField')}">
                            ${RANGE_FIELDS.map(([p, key]) => `<option value="${p}" ${p === tg.path ? 'selected' : ''}>${T(`labGenerator.rangeFields.${key}`)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="gen-range">${rangeField('range-min', 'labGenerator.axis.min', axis.range.min)}${rangeField('range-max', 'labGenerator.axis.max', axis.range.max)}${rangeField('range-step', 'labGenerator.axis.step', axis.range.step ?? '')}${rangeField('samples', 'labGenerator.axis.samples', axis.samples ?? 5, `min="2" title="${T('labGenerator.axis.samplesName')}"`)}
                    </div>
                </div>`;
                }
                const palette = isPaletteAxis(gen, name);
                const valueError = this._errorHtml(
                    { field: 'new-value', axis: name },
                    `gen-axis-${i}-error`
                );
                const values = Object.entries(axis.values ?? {})
                    .map(([v, w], j) => {
                        const editing =
                            this.mode.type === 'value' &&
                            this.mode.axis === name &&
                            this.mode.value === v;
                        const shown = palette ? paletteName(v) : v;
                        return `
                    <div class="gen-value${editing ? ' editing' : ''}">
                        <button type="button" class="gen-value-name" data-action="edit-value" data-axis="${esc(name)}" data-value="${esc(v)}" title="${T('labGenerator.axis.editValue')}">${this._valueButtonHtml(name, v, palette)}</button>
                        <input type="number" min="0" id="gen-axis-${i}-w${j}" data-field="weight" data-axis="${esc(name)}" data-value="${esc(v)}" value="${esc(w)}" aria-label="${T('labGenerator.axis.weight', { value: shown })}" title="${T('labGenerator.axis.weight', { value: shown })}">
                        <button type="button" class="gen-x" data-action="remove-value" data-axis="${esc(name)}" data-value="${esc(v)}" aria-label="${T('labGenerator.axis.removeValue', { value: shown })}" title="${T('labGenerator.axis.removeValue', { value: shown })}">×</button>
                    </div>`;
                    })
                    .join('');
                return `
                <div class="gen-axis" role="group" aria-labelledby="gen-axis-${i}">${axisHead(name, axis, i, 'labGenerator.axis.variants')}
                    ${values || `<p class="gen-help">${T('labGenerator.axis.noValues')}</p>`}
                    <div class="row">
                        <input type="text" data-field="new-value" data-axis="${esc(name)}" data-keep="new-value:${esc(name)}" placeholder="${T('labGenerator.axis.newValuePlaceholder')}" aria-label="${T('labGenerator.axis.newValue', { label: axis.label ?? name })}"${lang}${valueError.attrs}>
                        <button type="button" class="btn-secondary" data-action="add-value" data-axis="${esc(name)}" title="${T('labGenerator.axis.addValueHint')}">${T('labGenerator.axis.addValue')}</button>
                    </div>
                    ${valueError.box}
                </div>`;
            })
            .join('');

        // Boutons qui ouvrent une nouvelle fenêtre : flèche visible, mention lue (bonne pratique, RGAA 13.2)
        const newWindow = ` <span aria-hidden="true">↗</span><span class="sr-only"> ${T('labGenerator.newWindow')}</span>`;

        // Vitrine : la graine de chaque image est le bouton qui la rouvre dans la vue « Combinaison »
        const combo = this.mode.type === 'combination';
        const opened = combo && Number.isInteger(this.mode.from) ? this.mode.from : null;
        const showcase = gen.showcase
            .map((s, i) => {
                const name = T('labGenerator.openShowcase', { n: i + 1, seed: s.seed });
                const fixed = Object.entries(s.axes ?? {})
                    .map(([a, v]) => `${gen.axes[a]?.label ?? a} = ${this._valueText(a, v)}`)
                    .join(' · ');
                return `
            <div class="gen-value gen-shot${opened === i ? ' editing' : ''}">
                <button type="button" class="gen-seed" data-action="open-showcase" data-index="${i}" aria-label="${name}" title="${name}${fixed ? ` · ${esc(fixed)}` : ''}"${opened === i ? ' aria-current="true"' : ''}>${esc(s.seed)}</button>
                <input type="text" data-field="caption" data-index="${i}" value="${esc(s.caption ?? '')}" placeholder="${T('labGenerator.captionPlaceholder')}" aria-label="${T('labGenerator.caption', { n: i + 1, seed: s.seed })}"${lang}>
                <button type="button" class="gen-x" data-action="remove-showcase" data-index="${i}" aria-label="${T('labGenerator.removeShowcase', { n: i + 1 })}" title="${T('labGenerator.removeShowcase', { n: i + 1 })}">×</button>
            </div>`;
            })
            .join('');
        const showcaseActions = `
            <button type="button" class="btn-secondary" data-action="add-showcase" aria-disabled="${!combo}" aria-describedby="gen-showcase-help">${T('labGenerator.addShowcase')}</button>
            ${opened !== null ? `<button type="button" class="btn-secondary" data-action="replace-showcase">${T('labGenerator.replaceShowcase', { n: opened + 1 })}</button>` : ''}
            <p class="gen-help" id="gen-showcase-help">${T(combo ? 'labGenerator.addShowcaseHelpOn' : 'labGenerator.addShowcaseHelpOff')}</p>`;

        // Vue « Combinaison » : un menu par axe, une valeur ou « tirée par la graine »
        let combination = '';
        if (combo) {
            const drawn = drawnValues(gen, this.lab.currentSeed());
            const menus = Object.entries(gen.axes)
                .map(([name, axis], i) => {
                    const fixed = Object.hasOwn(this.mode.axes, name);
                    const palette = isPaletteAxis(gen, name);
                    const optionLang = !palette && axis.values !== undefined ? lang : '';
                    const options = combinationChoices(
                        axis,
                        fixed ? this.mode.axes[name] : undefined
                    )
                        .map(v => {
                            const selected = fixed && String(v) === String(this.mode.axes[name]);
                            return `<option value="${esc(String(v))}"${selected ? ' selected' : ''}${optionLang}>${esc(this._valueText(name, v))}</option>`;
                        })
                        .join('');
                    return `
                    <div class="field">
                        <label for="gen-combo-${i}">${this._authorHtml(axis.label ?? name)}</label>
                        <select id="gen-combo-${i}" data-field="combo" data-axis="${esc(name)}">
                            <option value=""${fixed ? '' : ' selected'}>${T('labGenerator.combination.drawn', { value: this._valueText(name, drawn[name]) })}</option>
                            ${options}
                        </select>
                    </div>`;
                })
                .join('');
            combination = `
            <div class="gen-combo" role="group" aria-labelledby="gen-combo-title" aria-describedby="gen-combo-help">
                <h3 class="gen-sub" id="gen-combo-title">${T('labGenerator.combination.title')}</h3>
                <p class="gen-help" id="gen-combo-help">${T('labGenerator.combination.help')}</p>
                ${opened !== null ? `<p class="gen-help">${T('labGenerator.combination.fromShowcase', { n: opened + 1, seed: gen.showcase[opened].seed })}</p>` : ''}
                ${menus || `<p class="gen-help">${T('labGenerator.noAxes')}</p>`}
            </div>`;
        }

        const recipeGroups = ['image', 'layer']
            .map(
                group =>
                    `<optgroup label="${T(`labGenerator.recipeGroups.${group}`)}">${Object.entries(
                        RECIPES
                    )
                        .filter(([, r]) => r.group === group)
                        .map(([key, r]) => `<option value="${key}">${esc(recipeLabel(r))}</option>`)
                        .join('')}</optgroup>`
            )
            .join('');

        const recipeError = this._errorHtml({ field: 'recipe-layer' }, 'gen-recipe-error');
        this.root.innerHTML = `
            <div class="row">
                <div class="field"><label for="gen-id">${T('labGenerator.id')}</label><input type="text" id="gen-id" data-field="id" value="${esc(gen.id)}"></div>
                <div class="field"><label for="gen-title">${T('labGenerator.genTitle')}</label><input type="text" id="gen-title" data-field="title" value="${esc(gen.title)}"${lang}></div>
            </div>
            <div class="field"><label for="gen-description">${T('labGenerator.description')}</label><textarea rows="2" id="gen-description" data-field="description"${lang}>${esc(gen.description)}</textarea></div>
            <button type="button" class="btn-secondary" data-action="translations" aria-haspopup="dialog">${this._translationsButtonHtml()}</button>

            <div id="gen-status"></div>
            <div class="layers-toolbar three">
                <button type="button" class="btn-secondary" data-action="edit-base">${T('labGenerator.editBase')}</button>
                <button type="button" class="btn-secondary" data-action="edit-combination" title="${T('labGenerator.combinationHint')}">${T('labGenerator.combinationMode')}</button>
                <button type="button" class="btn-secondary" data-action="edit-free">${T('labGenerator.freeMode')}</button>
            </div>
            ${combination}

            <h3 class="gen-sub">${T('labGenerator.axes')}</h3>
            ${axes || `<p class="gen-help">${T('labGenerator.noAxes')}</p>`}
            <div class="row">
                <input type="text" data-field="new-axis-label" data-keep="new-axis-label" placeholder="${T('labGenerator.newAxisPlaceholder')}" aria-label="${T('labGenerator.newAxis')}"${lang}>
                <div class="layers-toolbar" style="grid-template-columns:1fr 1fr">
                    <button type="button" class="btn-secondary" data-action="add-axis" title="${T('labGenerator.addVariantsHint')}">${T('labGenerator.addVariants')}</button>
                    <button type="button" class="btn-secondary" data-action="add-range-axis" title="${T('labGenerator.addRangeHint')}">${T('labGenerator.addRange')}</button>
                </div>
            </div>

            <h3 class="gen-sub">${T('labGenerator.recipesTitle')}</h3>
            <div class="row">
                <select data-field="recipe" data-keep="recipe" aria-label="${T('labGenerator.recipe')}">${recipeGroups}</select>
                <select data-field="recipe-layer" data-keep="recipe-layer" aria-label="${T('labGenerator.recipeLayer')}" title="${T('labGenerator.recipeLayer')}"${recipeError.attrs}>
                    ${layerOptions(gen.layers[gen.layers.length - 1].id)}
                </select>
            </div>
            ${recipeError.box}
            <button type="button" class="btn-secondary" data-action="add-recipe">${T('labGenerator.addRecipe')}</button>
            <p class="gen-help">${T('labGenerator.recipesHelp')}</p>

            <h3 class="gen-sub">${T('labGenerator.showcase')}</h3>
            ${showcase || `<p class="gen-help">${T('labGenerator.showcaseHelp')}</p>`}
            ${showcaseActions}

            <div class="gen-actions">
                <button type="button" class="btn-main" data-action="preview">${T('labGenerator.preview')}${newWindow}</button>
                <div class="layers-toolbar">
                    <button type="button" class="btn-secondary" data-action="planche">${T('labGenerator.planche')}${newWindow}</button>
                    <button type="button" class="btn-secondary" data-action="export">${T('labGenerator.export')}</button>
                    <button type="button" class="btn-secondary" data-action="publish">${T('labGenerator.publish')}</button>
                    <button type="button" class="btn-secondary" data-action="close">${T('labGenerator.close')}</button>
                </div>
            </div>`;
        this._renderStatus();
    }

    /** Bandeau au-dessus de l'image : ce que l'on est en train d'éditer. */
    _renderBadge() {
        const badge = document.getElementById('gen-mode-badge');
        if (!badge) return;
        badge.hidden = !this.gen;
        if (!this.gen) return;
        const m = this.mode;
        const title = this._shownHtml(['title']);
        badge.className = `gen-mode-badge ${m.type}`;
        badge.innerHTML =
            m.type === 'base'
                ? t('labGenerator.badge.base', { title })
                : m.type === 'value'
                  ? t('labGenerator.badge.value', {
                        title,
                        axis: this._shownHtml(['axes', m.axis, 'label']),
                        value: this._shownValueHtml(m.axis, m.value),
                    })
                  : m.type === 'combination'
                    ? t('labGenerator.badge.combination', {
                          title,
                          axes:
                              this._combinationSummaryHtml() || esc(t('labGenerator.badge.noAxes')),
                      })
                    : t('labGenerator.badge.free', { title });
        // Bandeau tronqué s'il est long (plusieurs axes) : le texte entier en info-bulle
        badge.title = badge.textContent;
    }

    _renderStatus() {
        this._renderBadge();
        const box = this.root.querySelector('#gen-status');
        if (!box || !this.gen) return;
        const m = this.mode;
        const label =
            m.type === 'base'
                ? t('labGenerator.status.baseHtml')
                : m.type === 'value'
                  ? t('labGenerator.status.valueHtml', {
                        axis: this._shownHtml(['axes', m.axis, 'label']),
                        value: this._shownValueHtml(m.axis, m.value),
                    })
                  : m.type === 'combination'
                    ? t('labGenerator.status.combinationHtml')
                    : t('labGenerator.status.freeHtml');
        const issues = validateGenerator(this.gen);
        // Paramètres des messages : textes d'auteur (noms d'axes, de valeurs, de calques),
        // tels qu'écrits, ou déjà résolus ({ text, lang })
        const message = ({ key, params = {} }) =>
            t(
                key,
                Object.fromEntries(
                    Object.entries(params).map(([k, v]) => [
                        k,
                        typeof v === 'number'
                            ? v
                            : typeof v === 'object' && v !== null
                              ? this._textHtml(v)
                              : this._authorHtml(v),
                    ])
                )
            );
        const notice = this.notice && {
            ...this.notice,
            params: {
                ...this.notice.params,
                // axe continu : on affiche son nom (traduit s'il l'a été), pas son identifiant
                ...(this.notice.params.axis !== undefined && {
                    axis: generatorText(this.gen, ['axes', this.notice.params.axis, 'label']),
                }),
            },
        };
        const validation = issues.length
            ? t('labGenerator.status.issues', {
                  count: issues.length,
                  list: `${issues.slice(0, 3).join(' · ')}${issues.length > 3 ? '…' : ''}`,
              })
            : t('labGenerator.status.valid');
        box.className = `gen-status gen-status-${m.type}`;
        box.innerHTML = `
            <div>${t('labGenerator.status.editing', { what: label })}</div>
            ${notice ? `<div class="gen-notice">${message(notice)}</div>` : ''}
            ${this.warnings.map(w => `<div class="gen-warn">${message(w)}</div>`).join('')}
            <div class="${issues.length ? 'gen-warn' : 'gen-ok'}">${esc(validation)}</div>`;
        // Le statut est redessiné à chaque retouche : la validation n'est annoncée que
        // lorsqu'elle change (pas à l'ouverture du générateur)
        const state = issues.join('\n');
        if (this._lastValidation !== undefined && this._lastValidation !== state)
            announce(validation);
        this._lastValidation = state;
    }

    // -----------------------------------------------------------------------
    // TRADUCTIONS (blocs i18n)
    // -----------------------------------------------------------------------

    /** Langue des traductions : celle qui n'est pas la langue du générateur. */
    _translationTarget() {
        return translationLocales(this.gen)[0];
    }

    /** Bouton : « Traductions EN · 3/22 », lu « Traductions en anglais : 3 textes traduits sur 22 ». */
    _translationsButtonHtml() {
        const target = this._translationTarget();
        const { done, total } = translationProgress(this.gen, target);
        const language = t(`lang.names.${target}`, {}, target);
        const shown = t('labGenerator.translations.button', {
            code: target.toUpperCase(),
            done,
            total,
        });
        const spoken = t('labGenerator.translations.buttonName', { language, count: done, total });
        return `<span aria-hidden="true">${esc(shown)}</span><span class="sr-only">${esc(spoken)}</span>`;
    }

    _openTranslations(opener) {
        if (!this.dialog || !this.gen) return;
        this._translationsOpener = opener;
        this._renderTranslations();
        this.dialog.showModal(); // focus enfermé dans la fenêtre, Échap la ferme
        this.dialog.querySelector('[data-tr]')?.focus(); // première traduction, prête à la saisie
    }

    /**
     * Contenu de la fenêtre : un tableau original / traduction, une ligne par texte, groupées
     * par objet (générateur, chaque axe, vitrine). Chaque champ est relié à son étiquette
     * (nature du texte + original) ; les originaux portent la langue du générateur, les
     * champs la langue de la traduction.
     */
    _renderTranslations() {
        const gen = this.gen;
        const source = gen.lang;
        const target = this._translationTarget();
        const T = (key, params) => esc(t(`labGenerator.translations.${key}`, params));
        const language = code => t(`lang.names.${code}`, {}, code);
        const texts = translatableTexts(gen, { locale: target });
        this._translationTexts = texts;

        const groupOf = ([head, id]) =>
            head === 'axes' ? `axis:${id}` : head === 'showcase' ? 'showcase' : 'generator';
        const axisName = id => this._authorHtml(gen.axes[id]?.label ?? id);
        const groupTitle = ([head, id]) =>
            head === 'axes'
                ? t('labGenerator.translations.groupAxis', { axis: axisName(id) })
                : T(head === 'showcase' ? 'groupShowcase' : 'groupGenerator');
        const kindHtml = ([head, id, field]) => {
            if (head === 'showcase') return T('kinds.caption', { n: id + 1 });
            if (head !== 'axes') return T(`kinds.${head}`);
            if (field === 'label') return T('kinds.label');
            if (field === 'description') return T('kinds.axisDescription');
            // Valeur : son axe, visible dans le titre du groupe, est rappelé aux lecteurs d'écran
            const ofAxis = t('labGenerator.translations.ofAxis', { axis: axisName(id) });
            return `${T('kinds.value')}<span class="sr-only">${ofAxis}</span>`;
        };
        const fieldHtml = ({ path }, i) => {
            const attrs = `id="gen-tr-${i}" data-tr="${i}" lang="${esc(target)}"`;
            const value = translationOf(gen, path, target);
            const long =
                path[0] === 'description' || (path[0] === 'axes' && path[2] === 'description');
            return long
                ? `<textarea rows="2" ${attrs}>${esc(value)}</textarea>`
                : `<input type="text" ${attrs} value="${esc(value)}">`;
        };

        const rows = [];
        let group = null;
        texts.forEach((entry, i) => {
            if (groupOf(entry.path) !== group) {
                if (group !== null) rows.push('</tbody>');
                group = groupOf(entry.path);
                rows.push(
                    `<tbody><tr><th colspan="2" scope="rowgroup">${groupTitle(entry.path)}</th></tr>`
                );
            }
            const original = entry.orphan
                ? `<span class="gen-tr-original gen-tr-orphan">${T('orphan')}</span>`
                : `<span class="gen-tr-original" lang="${esc(source)}">${esc(entry.original)}</span>`;
            rows.push(`
                <tr>
                    <td><label for="gen-tr-${i}"><span class="gen-tr-kind">${kindHtml(entry.path)}</span> ${original}</label></td>
                    <td>${fieldHtml(entry, i)}</td>
                </tr>`);
        });
        if (group !== null) rows.push('</tbody>');

        const { done, total } = translationProgress(gen, target);
        this.dialog.innerHTML = `
            <div class="gen-dialog-head">
                <h2 id="gen-tr-title">${T('title', { language: language(target) })}</h2>
                <p class="gen-tr-progress" id="gen-tr-progress">${T('progress', { count: done, total })}</p>
            </div>
            <p class="gen-help" id="gen-tr-help">${T('help')}</p>
            <div class="gen-tr-scroll">
                <table class="gen-tr-table" aria-labelledby="gen-tr-title">
                    <thead><tr>
                        <th scope="col">${T('original', { language: language(source) })}</th>
                        <th scope="col">${T('translation', { language: language(target) })}</th>
                    </tr></thead>
                    ${rows.join('')}
                </table>
            </div>
            <div class="gen-dialog-actions">
                <button type="button" class="btn-main" data-tr-close>${T('close')}</button>
            </div>`;
    }

    /** Saisie d'une traduction : écrite aussitôt dans le brouillon (vide = effacée). */
    _onTranslationInput(e) {
        const entry = this._translationTexts?.[Number(e.target.dataset.tr)];
        if (!entry || !this.gen) return;
        const el = e.target;
        setTranslation(this.gen, entry.path, this._translationTarget(), el.value);
        this._persist();
        this._updateTranslationProgress();
        if (e.type === 'change') this._renderStatus();
        this.lab.history?.touch();
    }

    /** Compteurs n/m de la fenêtre et du bouton, mis à jour sans redessiner (la saisie continue). */
    _updateTranslationProgress() {
        const { done, total } = translationProgress(this.gen, this._translationTarget());
        const progress = this.dialog?.querySelector('#gen-tr-progress');
        if (progress)
            progress.textContent = t('labGenerator.translations.progress', { count: done, total });
        const button = this.root.querySelector('[data-action="translations"]');
        if (button) button.innerHTML = this._translationsButtonHtml();
    }

    _closeTranslations() {
        if (this.dialog.open) this.dialog.close();
        this._onTranslationsClosed();
    }

    /**
     * Fermeture (bouton, Échap ou autre) : statut à jour, focus rendu au bouton qui a ouvert
     * la fenêtre. Une seule fois par ouverture.
     */
    _onTranslationsClosed() {
        if (!this._translationTexts) return;
        this._translationTexts = null;
        if (!this.gen) return;
        this._updateTranslationProgress();
        this._renderStatus();
        const opener = this._translationsOpener?.isConnected
            ? this._translationsOpener
            : this.root.querySelector('[data-action="translations"]');
        opener?.focus();
    }
}
