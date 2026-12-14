/**
 * lab.js - VisualSeed Lab Controller
 *
 * Le document édité est une liste de calques (this.layers). L'interface n'affiche
 * qu'une partie des options possibles : à la capture, seuls les champs réellement
 * modifiés par l'utilisateur écrasent le calque stocké (voir _mergeEdits), afin de
 * ne pas perdre ce que l'UI ne sait pas représenter (layoutModes pondérés,
 * accentUsage, styleProbabilities, densité pondérée…).
 */

import { VisualSeed } from './VisualSeed.js';
import { GeneratorPanel } from './lab-generator.js';
import { LAB_IMPORT_KEY } from './generator-view.js';
import { t, initI18n, bindI18n, translateDOM, createLocaleSwitch, getLocale } from './i18n.js';
import { initLayout, LAYOUT_EVENT } from './lab-layout.js';
import { LabExport } from './lab-export.js';
import { LabHistory } from './lab-history.js';
import { announce, setFieldError, showDialog, h, fill } from './lab-dialog.js';
import { readUntrustedJson, documentIssues } from './generator.js';
import {
    NO_JITTER_SHAPES,
    JITTER_CHECK,
    readStrokes,
    readNumber,
    setStrokes,
    showNumber,
    syncStrokes,
    refreshStrokeNotes,
    refreshJitterNote,
    updateGridJitterState,
} from './lab-strokes.js';

// Langue de l'interface : textes marqués de la page, puis sélecteur FR / EN de l'en-tête.
// Les noms des formes, dispositions, modes, ancres et textures viennent des dictionnaires
// (rubrique params) ; les listes se retraduisent seules (data-i18n sur chaque option).
initI18n();
document.getElementById('locale-switch')?.replaceWith(createLocaleSwitch());

const SHAPE_DEFS = VisualSeed.SHAPE_TYPES.map(id => ({ id }));
const SHAPE_PARAMS = [
    ['usage', 'lab.shapes.weight'],
    ['sizeSmall', 'lab.shapes.small'],
    ['sizeMedium', 'lab.shapes.medium'],
    ['sizeLarge', 'lab.shapes.large'],
];

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const randomSeed = () => Math.random().toString(36).substring(2, 10);

/** Option de liste dont le texte suit la langue de l'interface. */
function i18nOption(value, key) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.dataset.i18n = key;
    opt.textContent = t(key);
    return opt;
}

class LabController {
    constructor() {
        this.canvas = document.getElementById('lab-canvas');
        this.jsonPanel = document.getElementById('json-live');
        this.layers = [];
        this.activeLayerIndex = 0;
        this._uiSnapshot = null;
        this._debounce = null;
        this.init();
    }

    async init() {
        // Colonnes, sections repliables et onglets : avant le chargement des textures
        initLayout();
        await VisualSeed.initTextures();
        this.buildLayoutOptions();
        this.buildPaletteOptions();
        this.buildBlendOptions();
        this.buildOriginOptions();
        this.buildShapeCards();
        this.bindEvents();
        this.resizeCanvas();
        this.initLayers();
        this.generatorPanel = new GeneratorPanel(this);
        await this._openFromUrl();
        // Graine visible dès l'ouverture (sinon celle tirée par currentSeed resterait cachée)
        const seedField = document.getElementById('p-seed');
        if (!seedField.value) seedField.value = this.currentSeed();
        this.exporter = new LabExport(this);
        // Annuler / Rétablir : l'état ouvert (image, générateur) est le point de départ
        this.history = new LabHistory(this);
        this.scheduleRedraw();
        // L'image suit la taille de sa zone : changements de disposition (colonnes, sections,
        // onglets) tout de suite, le reste (fenêtre, polices…) par le ResizeObserver
        window.addEventListener(LAYOUT_EVENT, () => this.resizeCanvas());
        const box = this.canvas.parentElement;
        if (typeof ResizeObserver === 'function')
            new ResizeObserver(() => this.resizeCanvas()).observe(box);
        else window.addEventListener('resize', () => this.resizeCanvas());
        // Textes calculés (liste des calques, nombre de formes) : retraduits ici ; les listes
        // et le panneau se retraduisent seuls
        window.addEventListener('localechange', () => {
            this.renderLayersUI();
            this._refreshShapeCards();
            // Résumé du dégradé et défaut de la grille flottante (nombre écrit dans la langue)
            this._refreshVariableNotes(this.layers[this.activeLayerIndex]);
            updateGridJitterState();
        });
    }

    /**
     * lab.html?import=1        → image transmise par la galerie (document résolu + graine)
     * lab.html?generator=<id>  → ouvre un générateur publié dans le panneau Générateur
     * lab.html?draft=1         → reprend le brouillon de générateur
     */
    async _openFromUrl() {
        const params = new URLSearchParams(location.search);
        if (params.has('import')) {
            // Image envoyée par « Ouvrir dans le Labo » : donnée non fiable (axe A3), toute page
            // de la même origine peut écrire cette clé. Refusée avec une fenêtre s'il le faut.
            let raw = null;
            try {
                raw = localStorage.getItem(LAB_IMPORT_KEY);
            } catch {
                /* stockage indisponible */
            }
            if (raw) {
                const read = readUntrustedJson(raw, { kind: 'document' });
                const reason = read.error ?? documentIssues(read.value).slice(0, 3).join(' ; ');
                if (reason) {
                    showDialog({
                        title: t('lab.import.sentTitle'),
                        content: [h('p', {}, t('lab.import.sentText', { reason }))],
                        actions: [{ label: t('lab.import.close'), value: 'close', primary: true }],
                    });
                    announce(t('lab.import.sentTitle'));
                } else this.loadDocument(read.value);
            }
        } else if (params.get('generator')) {
            await this.generatorPanel.openPublished(params.get('generator'));
        } else if (params.has('draft')) {
            this.generatorPanel.openDraft();
        }
    }

    /** Document courant (calque actif inclus), utilisé par le panneau Générateur et l'export. */
    getDocument() {
        this._storeActiveLayerFromUI();
        this._ensureLayerStructure();
        return {
            engineVersion: VisualSeed.ENGINE_VERSION,
            seed: this.currentSeed(),
            layers: structuredClone(this.layers),
        };
    }

    /**
     * Graine de l'image affichée : celle du champ « Graine ». Champ vide : une graine tirée au
     * hasard une fois, gardée tant que le champ reste vide, pour que l'image ne change pas à
     * chaque retouche et que l'aperçu de l'axe, la vitrine et l'export reprennent la même.
     */
    currentSeed() {
        const typed = document.getElementById('p-seed')?.value;
        if (typed) return typed;
        this._autoSeed ??= randomSeed();
        return this._autoSeed;
    }

    /**
     * Charge un document dans l'une des formes acceptées :
     * { seed, layers, activeLayerIndex } | { seed, options } | options brutes.
     * Le document est dessiné par le moteur courant ; l'export écrit sa version.
     */
    loadDocument(data, { randomSeedIfMissing = false } = {}) {
        const seedEl = document.getElementById('p-seed');
        if (data.seed) seedEl.value = data.seed;
        else if (randomSeedIfMissing) seedEl.value = randomSeed();

        const isMulti = Array.isArray(data.layers) && data.layers.length > 0;
        this.layers = structuredClone(isMulti ? data.layers : [data.options ?? data]);
        this.layers.forEach(layer => delete layer.engineVersion);
        this.activeLayerIndex = isMulti ? (data.activeLayerIndex ?? 0) : 0;
        this._ensureLayerStructure();
        this._setOptionsToUI(this.layers[this.activeLayerIndex]);
        this._updateBgFieldsState();
        this.renderLayersUI();
        this.scheduleRedraw();
    }

    buildLayoutOptions() {
        const select = document.getElementById('p-layout');
        if (!select) return;
        select.replaceChildren(
            ...VisualSeed.LAYOUT_MODES.map(mode => i18nOption(mode, `params.layouts.${mode}`))
        );
    }

    /** Palettes : nom affiché dans la langue de l'interface (comme paletteName), identifiant en valeur. */
    buildPaletteOptions() {
        const select = document.getElementById('p-palette');
        if (!select) return;
        for (const name of Object.keys(VisualSeed.PALETTES))
            select.appendChild(i18nOption(name, `palettes.${name}`));
    }

    buildBlendOptions() {
        const select = document.getElementById('p-layer-blend');
        if (!select) return;
        select.replaceChildren(
            ...VisualSeed.BLEND_MODES.map(mode => i18nOption(mode, `params.blends.${mode}`))
        );
    }

    /** Ancres d'origine : « Tiers (au hasard) » quand l'ancre a plusieurs points. */
    buildOriginOptions() {
        const select = document.getElementById('p-origin');
        if (!select) return;
        const options = Object.entries(VisualSeed.ORIGIN_ANCHORS).map(([anchor, points]) => {
            const opt = document.createElement('option');
            opt.value = anchor;
            return bindI18n(opt, o => {
                const name = t(`params.anchors.${anchor}`);
                o.textContent = points.length > 1 ? t('lab.layout.randomAnchor', { name }) : name;
            });
        });
        select.replaceChildren(...options, i18nOption('custom', 'lab.layout.customOrigin'));
    }

    buildShapeCards() {
        const container = document.getElementById('shapes-container');
        SHAPE_DEFS.forEach(def => {
            const card = document.createElement('div');
            card.className = 'shape-card';
            card.dataset.shape = def.id;
            // Groupe nommé par la forme : « Poids », « Petite »… se lisent dans ce contexte
            card.setAttribute('role', 'group');
            card.setAttribute('aria-labelledby', `sh-${def.id}-name`);
            let params = SHAPE_PARAMS.map(
                ([suffix, key]) => `
                    <div class="mini-field">
                        <label for="sh-${def.id}-${suffix}" data-i18n="${key}"></label>
                        <input type="number" id="sh-${def.id}-${suffix}" data-shape-param="${def.id}-${suffix}" value="0" min="0" max="100" placeholder="0">
                    </div>`
            ).join('');
            // « Variation (0 à 1) » (jitter) : vide = option absente (le moteur prend 1) ;
            // absente des formes qui l'ignorent
            if (!NO_JITTER_SHAPES.includes(def.id)) {
                const id = `sh-${def.id}-jitter`;
                params += `
                    <div class="mini-field jitter">
                        <label for="${id}" data-i18n="lab.shapes.jitter"></label>
                        <input type="number" id="${id}" data-shape-param="${def.id}-jitter" value="" min="0" max="1" step="0.05" placeholder="1">
                    </div>
                    <p class="field-error" id="${id}-error" hidden></p>
                    <p class="gen-help field-note" id="${id}-variable" data-i18n="lab.strokes.variable" hidden></p>`;
            }
            card.innerHTML = `
                <div class="shape-header">
                    <input type="checkbox" id="sh-${def.id}" data-shape-toggle="${def.id}">
                    <label for="sh-${def.id}" id="sh-${def.id}-name" data-i18n="params.shapes.${def.id}"></label>
                </div>
                <div class="shape-params">${params}
                </div>
            `;
            translateDOM(card);
            container.appendChild(card);

            const chk = card.querySelector(`#sh-${def.id}`);
            chk.addEventListener('change', () => {
                // La carte se déplie ou se replie sur place ; l'ordre ne change qu'au
                // chargement d'un calque (le focus reste sur la case)
                this._refreshShapeCards();
                this.scheduleRedraw();
            });
            card.classList.add('disabled');
        });

        this._enableShape('lines', 50);
        this._enableShape('circles', 30);
        this._refreshShapeCards({ sort: true });
    }

    /**
     * Cartes de formes : une forme utilisée est dépliée (poids et tailles), les autres
     * forment une liste compacte de cases. `sort` place les formes utilisées en premier.
     * Le titre de la section donne le nombre de formes utilisées.
     */
    _refreshShapeCards({ sort = false } = {}) {
        const container = document.getElementById('shapes-container');
        if (!container) return;
        const cards = SHAPE_DEFS.map(def =>
            container.querySelector(`.shape-card[data-shape="${def.id}"]`)
        ).filter(Boolean);
        for (const card of cards)
            card.classList.toggle('disabled', !card.querySelector('[data-shape-toggle]').checked);
        const used = cards.filter(card => !card.classList.contains('disabled'));
        if (sort) container.append(...used, ...cards.filter(card => !used.includes(card)));
        this._usedShapes = used.length;
        const count = document.getElementById('shapes-count');
        if (count) count.textContent = t('lab.shapes.used', { count: used.length });
    }

    _enableShape(id, usage) {
        const chk = document.getElementById(`sh-${id}`);
        if (!chk) return;
        chk.checked = true;
        chk.closest('.shape-card').classList.remove('disabled');
        const u = document.querySelector(`[data-shape-param="${id}-usage"]`);
        if (u) u.value = usage;
    }

    // -----------------------------------------------------------------------
    // LAYERS
    // -----------------------------------------------------------------------

    initLayers() {
        this.layers = [];
        this.layers = [{ id: t('lab.layers.baseId'), ...this._captureLayerOptions() }];
        this.activeLayerIndex = 0;
        this._uiSnapshot = this.getOptions();
        this._ensureLayerStructure();
        this.renderLayersUI();
        this._updateBgFieldsState();
        this._updateOriginFieldsState();
        updateGridJitterState();
    }

    /**
     * Identifiant unique de calque, dans la langue de l'interface à sa création
     * (« calque-2 », « layer-2 ») : la graine du calque en dérive, il ne change plus ensuite.
     */
    _newLayerId() {
        const used = new Set(this.layers.map(l => l.id));
        let n = this.layers.length + 1;
        while (used.has(t('lab.layers.newId', { n }))) n++;
        return t('lab.layers.newId', { n });
    }

    _readLayerOpacity() {
        const v = parseInt(document.getElementById('p-layer-opacity')?.value, 10);
        return Number.isNaN(v) ? 1 : v / 100;
    }

    /**
     * Calque actif = calque stocké + modifications faites dans l'UI depuis son chargement.
     * Opacité et mode de fusion sont lus directement depuis les contrôles.
     */
    _captureLayerOptions(ui = this.getOptions()) {
        const stored = this.layers[this.activeLayerIndex];
        const options =
            stored && this._uiSnapshot ? this._mergeEdits(stored, ui, this._uiSnapshot) : ui;
        options.layerOpacity = this._readLayerOpacity();
        options.compositeOperation =
            document.getElementById('p-layer-blend')?.value || 'source-over';
        // Les calques non-base n'ont pas de fond
        if (this.activeLayerIndex > 0) {
            delete options.backgroundColor;
            delete options.bgTexture;
        }
        return options;
    }

    /**
     * Fusion récursive : une valeur de l'UI identique à l'instantané (UI au chargement du
     * calque, puis à son dernier enregistrement) n'a pas été touchée → on garde la valeur
     * stockée (éventuellement absente).
     * Une clé présente dans l'instantané mais retirée de l'UI (forme décochée, couleur
     * vidée) est supprimée. Les clés que l'UI ne gère pas sont conservées.
     */
    _mergeEdits(stored, ui, snapshot) {
        if (sameValue(ui, snapshot)) return structuredClone(stored);
        if (!isPlainObject(ui) || !isPlainObject(stored)) return structuredClone(ui);

        const snap = isPlainObject(snapshot) ? snapshot : {};
        const out = {};
        for (const key of new Set([...Object.keys(stored), ...Object.keys(ui)])) {
            if (key in ui) {
                const v = this._mergeEdits(stored[key], ui[key], snap[key]);
                if (v !== undefined) out[key] = v;
            } else if (!(key in snap)) {
                out[key] = structuredClone(stored[key]);
            }
        }
        return out;
    }

    _ensureLayerStructure() {
        if (!Array.isArray(this.layers) || this.layers.length === 0) {
            this.layers = [this.getOptions()];
        }
        this.layers.forEach((layer, i) => {
            if (layer.layerOpacity === undefined) layer.layerOpacity = 1;
            if (!layer.compositeOperation) layer.compositeOperation = 'source-over';
            if (i > 0) {
                delete layer.backgroundColor;
                delete layer.bgTexture;
            }
        });
        if (this.activeLayerIndex < 0) this.activeLayerIndex = 0;
        if (this.activeLayerIndex >= this.layers.length) {
            this.activeLayerIndex = this.layers.length - 1;
        }
    }

    renderLayersUI() {
        const list = document.getElementById('layers-list');
        const select = document.getElementById('layer-active-select');
        const opacity = document.getElementById('p-layer-opacity');
        const blend = document.getElementById('p-layer-blend');

        this._ensureLayerStructure();

        // Affichage du dessus de la pile (dernier calque dessiné) vers la base, comme dans un
        // logiciel de dessin ; data-layer-index et la valeur des options gardent l'index réel
        const topFirst = this.layers.map((layer, i) => [layer, i]).reverse();

        if (list) {
            // La liste est refaite à chaque changement : le focus revient au même calque
            const focused = list.contains(document.activeElement)
                ? document.activeElement.dataset.layerIndex
                : null;
            list.innerHTML = '';
            // Construit sans innerHTML : l'id d'un calque importé reste du texte
            const make = (tag, props) => Object.assign(document.createElement(tag), props);
            topFirst.forEach(([layer, i]) => {
                // Un bouton par calque (RGAA 7.1) ; le calque actif est marqué par aria-pressed
                const item = make('button', {
                    type: 'button',
                    className: `layer-item${i === this.activeLayerIndex ? ' active' : ''}`,
                });
                item.setAttribute('aria-pressed', String(i === this.activeLayerIndex));
                item.dataset.layerIndex = i;
                const meta = make('span', { className: 'meta' });
                meta.append(
                    make('strong', {
                        textContent: layer.id ?? t('lab.layers.unnamed', { n: i + 1 }),
                    }),
                    make('small', {
                        textContent: t(i === 0 ? 'lab.layers.baseHint' : 'lab.layers.overlayHint'),
                    })
                );
                const blend = layer.compositeOperation || 'source-over';
                item.append(
                    meta,
                    make('span', {
                        className: 'layer-badge',
                        textContent: t(`params.blends.${blend}`, {}, blend),
                    })
                );
                item.addEventListener('click', () => this.selectLayer(i));
                list.appendChild(item);
            });
            if (focused !== null && focused !== undefined)
                list.querySelector(`[data-layer-index="${focused}"]`)?.focus();
        }

        if (select) {
            select.innerHTML = '';
            topFirst.forEach(([, i]) => {
                const opt = document.createElement('option');
                opt.value = String(i);
                const name = this.layers[i].id ?? t('lab.layers.unnamed', { n: i + 1 });
                opt.textContent = i === 0 ? t('lab.layers.baseOption', { name }) : name;
                if (i === this.activeLayerIndex) opt.selected = true;
                select.appendChild(opt);
            });
        }

        const active = this.layers[this.activeLayerIndex];
        if (opacity) opacity.value = Math.round((active.layerOpacity ?? 1) * 100);
        if (blend) blend.value = active.compositeOperation || 'source-over';
        this.refreshLayerOrderControls();
    }

    // -----------------------------------------------------------------------
    // ORDRE DES CALQUES
    // -----------------------------------------------------------------------

    /**
     * Sur une valeur d'axe du panneau Générateur, l'ordre ne se change pas : les variantes
     * n'enregistrent que des écarts par calque (patches), pas l'ordre de la pile. Dans la vue
     * « Combinaison », rien ne se retouche.
     */
    isLayerOrderLocked() {
        const panel = this.generatorPanel;
        return !!(panel?.gen && ['value', 'combination'].includes(panel.mode?.type));
    }

    /**
     * Vue « Combinaison » du panneau Générateur : l'image est celle de la galerie (plusieurs
     * axes à la fois) ; une retouche ne saurait à quelle valeur s'appliquer, elle est bloquée.
     */
    isEditLocked() {
        const panel = this.generatorPanel;
        return !!(panel?.gen && panel.mode?.type === 'combination');
    }

    /**
     * Réglages du calque, boutons des calques et import JSON désactivés pendant la vue
     * « Combinaison » (<fieldset disabled> : chaque champ garde son propre état, lisible) ;
     * le choix du calque actif et les titres de sections restent utilisables.
     */
    refreshEditLock() {
        const locked = this.isEditLocked();
        for (const box of document.querySelectorAll('fieldset[data-edit-lock]')) {
            box.disabled = locked;
        }
        const note = document.getElementById('edit-locked');
        if (note) note.hidden = !locked;
    }

    /**
     * Le calque actif peut-il monter (delta = +1, vers le dessus) ou descendre (-1) ?
     * La base (index 0) reste en bas : elle peint le fond et n'est jamais omise.
     */
    canMoveLayer(delta) {
        const from = this.activeLayerIndex,
            to = from + delta;
        return !this.isLayerOrderLocked() && from > 0 && to >= 1 && to < this.layers.length;
    }

    /** État et nom des boutons Monter / Descendre, mention du verrou. */
    refreshLayerOrderControls() {
        const layer = this.layers?.[this.activeLayerIndex];
        const name = layer?.id ?? t('lab.layers.unnamed', { n: this.activeLayerIndex + 1 });
        for (const [id, delta, key] of [
            ['move-layer-up', 1, 'lab.layers.moveUpNamed'],
            ['move-layer-down', -1, 'lab.layers.moveDownNamed'],
        ]) {
            const btn = document.getElementById(id);
            if (!btn) continue;
            btn.setAttribute('aria-disabled', String(!this.canMoveLayer(delta)));
            btn.setAttribute('aria-label', t(key, { name }));
        }
        const locked = document.getElementById('layers-order-locked');
        if (locked) locked.hidden = !this.isLayerOrderLocked();
    }

    /**
     * Déplace le calque actif d'un cran dans la pile. Ses formes ne changent pas : la graine
     * d'un calque dérive de son id, pas de sa position.
     */
    moveLayer(delta) {
        if (!this.canMoveLayer(delta)) return;
        this.history?.begin();
        this._storeActiveLayerFromUI();
        const from = this.activeLayerIndex;
        const [layer] = this.layers.splice(from, 1);
        this.layers.splice(from + delta, 0, layer);
        this.activeLayerIndex = from + delta;
        this.renderLayersUI();
        this.scheduleRedraw();
        const status = document.getElementById('layers-status');
        if (status) {
            status.textContent = t(delta > 0 ? 'lab.layers.movedUp' : 'lab.layers.movedDown', {
                name: layer.id ?? t('lab.layers.unnamed', { n: this.activeLayerIndex + 1 }),
                pos: this.layers.length - this.activeLayerIndex,
                count: this.layers.length,
            });
        }
        this.history?.commit();
    }

    /** Changer de calque actif n'est pas une retouche : la retouche en cours est enregistrée avant. */
    selectLayer(index) {
        this.history?.flush();
        this._storeActiveLayerFromUI();
        this.activeLayerIndex = index;
        this._setOptionsToUI(this.layers[this.activeLayerIndex]);
        this._updateBgFieldsState();
        this.renderLayersUI();
        this.scheduleRedraw();
    }

    _storeActiveLayerFromUI() {
        if (!this.layers[this.activeLayerIndex]) return;
        // Vue « Combinaison » : les calques sont ceux de la galerie, tels quels (l'UI ne sait pas
        // représenter toutes les valeurs : une opacité de 0,333 deviendrait 0,33)
        if (this.isEditLocked()) return;
        const ui = this.getOptions();
        this.layers[this.activeLayerIndex] = this._captureLayerOptions(ui);
        // Le calque enregistré reflète désormais cette UI : elle devient l'instantané de
        // référence. Sinon, une forme cochée puis décochée (ou une couleur saisie puis
        // effacée) depuis le chargement du calque n'était pas retirée.
        this._uiSnapshot = ui;
        // Mention « Valeur variable » retirée dès qu'un champ a écrit une valeur ordinaire
        this._refreshVariableNotes(this.layers[this.activeLayerIndex]);
    }

    /** Mentions « Valeur variable » (traits, contours, variation des formes), résumé du dégradé. */
    _refreshVariableNotes(layer) {
        refreshStrokeNotes(layer);
        for (const def of SHAPE_DEFS) {
            if (!NO_JITTER_SHAPES.includes(def.id))
                refreshJitterNote(def.id, layer?.shapes?.[def.id]?.jitter);
        }
    }

    addLayer() {
        if (this.isEditLocked()) return;
        this.history?.begin();
        this._storeActiveLayerFromUI();
        const base = structuredClone(this.layers[this.activeLayerIndex] || this.getOptions());
        delete base.backgroundColor;
        delete base.bgTexture;
        base.id = this._newLayerId();
        base.layerOpacity = 1;
        base.compositeOperation = 'source-over';
        this.layers.push(base);
        this.activeLayerIndex = this.layers.length - 1;
        this._setOptionsToUI(base);
        this._updateBgFieldsState();
        this.renderLayersUI();
        this.scheduleRedraw();
        this.history?.commit();
    }

    duplicateLayer() {
        if (this.isEditLocked()) return;
        this.history?.begin();
        this._storeActiveLayerFromUI();
        const copy = structuredClone(this.layers[this.activeLayerIndex] || this.getOptions());
        copy.id = this._newLayerId();
        this.layers.splice(this.activeLayerIndex + 1, 0, copy);
        this.activeLayerIndex += 1;
        this._ensureLayerStructure();
        this._setOptionsToUI(this.layers[this.activeLayerIndex]);
        this._updateBgFieldsState();
        this.renderLayersUI();
        this.scheduleRedraw();
        this.history?.commit();
    }

    removeLayer() {
        if (this.layers.length <= 1 || this.isEditLocked()) return;
        this.history?.begin();
        this.layers.splice(this.activeLayerIndex, 1);
        this.activeLayerIndex = Math.max(0, this.activeLayerIndex - 1);
        this._ensureLayerStructure();
        this._setOptionsToUI(this.layers[this.activeLayerIndex]);
        this._updateBgFieldsState();
        this.renderLayersUI();
        this.scheduleRedraw();
        this.history?.commit();
    }

    /**
     * Grise/désactive "Couleur Fond" et "Texture du Fond" pour les calques overlay (index > 0).
     */
    _updateBgFieldsState() {
        const isBase = this.activeLayerIndex === 0;
        const bgFieldIds = [
            'p-bg',
            'p-bg-picker',
            'p-bgtextype',
            'p-bgtexvar',
            'p-bgtexop',
            'p-bgtexblend',
        ];
        bgFieldIds.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.disabled = !isBase;
        });
        document.getElementById('bg-color-grp')?.classList.toggle('bg-overlay-disabled', !isBase);
        document.getElementById('bg-tex-grp')?.classList.toggle('bg-overlay-disabled', !isBase);
    }

    /** Les coordonnées X / Y ne s'éditent que pour une origine personnalisée. */
    _updateOriginFieldsState() {
        const custom = document.getElementById('p-origin')?.value === 'custom';
        for (const id of ['p-origin-x', 'p-origin-y']) {
            const el = document.getElementById(id);
            if (el) el.disabled = !custom;
        }
    }

    // -----------------------------------------------------------------------
    // EVENTS
    // -----------------------------------------------------------------------

    bindEvents() {
        // Réglages des trois zones : le panneau Générateur garde ses propres événements ;
        // l'import JSON et le menu de l'aperçu de l'axe ne touchent pas au calque
        const layout = document.querySelector('.lab-layout');
        const ignored = e => e.target.id === 'json-import' || e.target.dataset?.role === 'axis';

        // Chaque réglage est une retouche (regroupées par l'historique), sauf le choix du
        // calque actif, qui est une navigation
        layout.addEventListener('input', e => {
            if (ignored(e)) return;
            this._syncControls(e);
            this.scheduleRedraw();
            if (!['p-layer-opacity', 'p-layer-blend'].includes(e.target.id)) {
                this._storeActiveLayerFromUI();
            }
            this.history?.touch();
        });
        layout.addEventListener('change', e => {
            if (ignored(e)) return;
            this._syncControls(e);
            this.scheduleRedraw();
            if (
                !['p-layer-opacity', 'p-layer-blend', 'layer-active-select'].includes(e.target.id)
            ) {
                this._storeActiveLayerFromUI();
            }
            if (e.target.id !== 'layer-active-select') this.history?.touch();
        });

        // Choisir une palette libère les couleurs explicites, sinon elles la masqueraient
        // (écouteur posé sur le champ : il s'exécute avant l'enregistrement du calque)
        document.getElementById('p-palette')?.addEventListener('change', e => {
            if (e.target.value === 'none') return;
            for (const id of ['p-bg', 'p-accentcolor', 'p-fgcolor']) {
                const el = document.getElementById(id);
                if (el && !el.disabled) el.value = '';
            }
        });

        document
            .getElementById('p-origin')
            ?.addEventListener('change', () => this._updateOriginFieldsState());

        document.getElementById('regenerate').addEventListener('click', () => {
            this.history?.begin();
            document.getElementById('p-seed').value = randomSeed();
            this.scheduleRedraw();
            this.history?.commit();
        });

        document.getElementById('add-layer')?.addEventListener('click', () => this.addLayer());
        document
            .getElementById('remove-layer')
            ?.addEventListener('click', () => this.removeLayer());
        document
            .getElementById('duplicate-layer')
            ?.addEventListener('click', () => this.duplicateLayer());
        document
            .getElementById('move-layer-up')
            ?.addEventListener('click', () => this.moveLayer(1));
        document
            .getElementById('move-layer-down')
            ?.addEventListener('click', () => this.moveLayer(-1));

        document.getElementById('layer-active-select')?.addEventListener('change', e => {
            this.selectLayer(parseInt(e.target.value, 10) || 0);
        });

        document.getElementById('p-layer-opacity')?.addEventListener('input', () => {
            if (!this.layers[this.activeLayerIndex]) return;
            this.layers[this.activeLayerIndex].layerOpacity = this._readLayerOpacity();
            this.scheduleRedraw();
        });

        document.getElementById('p-layer-blend')?.addEventListener('change', e => {
            if (!this.layers[this.activeLayerIndex]) return;
            this.layers[this.activeLayerIndex].compositeOperation = e.target.value || 'source-over';
            this.renderLayersUI();
            this.scheduleRedraw();
        });

        for (const id of ['p-canvas-width', 'p-canvas-height']) {
            document.getElementById(id).addEventListener('change', () => {
                this.resizeCanvas();
                this.scheduleRedraw();
            });
        }

        document.getElementById('apply-json').addEventListener('click', () => this.applyJson());
        // L'erreur de l'import s'efface dès que l'on corrige le texte
        document.getElementById('json-import')?.addEventListener('input', e => {
            if (e.target.getAttribute('aria-invalid'))
                setFieldError(e.target, document.getElementById('json-import-error'), '');
        });
        document
            .getElementById('copy-json')
            ?.addEventListener('click', () => this.copyJsonToClipboard());
        document
            .getElementById('download-json')
            ?.addEventListener('click', () => this.downloadJsonFile());
    }

    async copyJsonToClipboard() {
        const json = this.jsonPanel.textContent;
        try {
            await navigator.clipboard.writeText(json);
            announce(t('lab.json.copied'));
            const btn = document.getElementById('copy-json');
            const txt = btn.querySelector('.txt');
            if (txt) {
                txt.textContent = t('lab.json.copied');
                btn.style.borderColor = '#fff';
                setTimeout(() => {
                    txt.textContent = t('lab.json.copy'); // langue en vigueur à ce moment
                    btn.style.borderColor = '';
                }, 2000);
            }
        } catch (err) {
            console.error('Erreur copie:', err);
            announce(t('lab.json.copyFailed'));
        }
    }

    downloadJsonFile() {
        const json = this.jsonPanel.textContent;
        const presetId = document.getElementById('p-id')?.value.trim() || 'visualseed-export';
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${presetId}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    _syncControls(e) {
        const t = e.target;
        if (!t) return;
        // Traits et contours, grille flottante, variation des formes
        syncStrokes(e);

        const pickerPairs = [
            ['p-bg-picker', 'p-bg'],
            ['p-accentcolor-picker', 'p-accentcolor'],
            ['p-fgcolor-picker', 'p-fgcolor'],
        ];
        for (const [pickerId, textId] of pickerPairs) {
            if (t.id === pickerId) {
                document.getElementById(textId).value = t.value;
            } else if (t.id === textId && t.value.match(/^#[0-9a-f]{6}$/i)) {
                document.getElementById(pickerId).value = t.value;
            }
        }

        if (t.id === 'p-hue-picker') {
            document.getElementById('p-hue').value = this._rgbToHue(t.value);
        } else if (t.id === 'p-hue' && t.value !== '') {
            document.getElementById('p-hue-picker').value = this._hueToHex(parseInt(t.value, 10));
        }

        const sliderLabels = {
            'p-density': { label: 'p-density-val', format: v => v },
            'p-size-small': { label: 'p-size-small-val', format: v => (v / 100).toFixed(2) },
            'p-size-medium': { label: 'p-size-medium-val', format: v => (v / 100).toFixed(1) },
            'p-size-large': { label: 'p-size-large-val', format: v => (v / 100).toFixed(1) },
        };
        const sl = sliderLabels[t.id];
        if (sl) {
            const el = document.getElementById(sl.label);
            if (el) el.textContent = sl.format(parseInt(t.value, 10));
        }
    }

    _rgbToHue(hex) {
        const r = parseInt(hex.slice(1, 3), 16) / 255;
        const g = parseInt(hex.slice(3, 5), 16) / 255;
        const b = parseInt(hex.slice(5, 7), 16) / 255;
        const max = Math.max(r, g, b),
            min = Math.min(r, g, b);
        let h;
        if (max === min) h = 0;
        else if (max === r) h = (g - b) / (max - min) + (g < b ? 6 : 0);
        else if (max === g) h = (b - r) / (max - min) + 2;
        else h = (r - g) / (max - min) + 4;
        return Math.round(h * 60);
    }

    _hueToHex(h) {
        const f = (n, k = (n + h / 30) % 12) => 0.5 - 0.5 * Math.max(Math.min(k - 3, 9 - k, 1), -1);
        const rgb = [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
        return '#' + rgb.map(x => x.toString(16).padStart(2, '0')).join('');
    }

    scheduleRedraw() {
        clearTimeout(this._debounce);
        this._debounce = setTimeout(() => {
            this._debounce = null;
            this.draw();
        }, 80);
    }

    /** Rendu en attente fait tout de suite (l'historique photographie l'état qui en sort). */
    flushRedraw() {
        if (this._debounce === null) return;
        clearTimeout(this._debounce);
        this._debounce = null;
        this.draw();
    }

    applyJson() {
        if (this.isEditLocked()) return;
        const input = document.getElementById('json-import');
        const error = document.getElementById('json-import-error');
        // Erreur sous le champ, reliée ; le focus y revient pour corriger
        const refuse = text => {
            setFieldError(input, error, text);
            input.focus();
        };
        const val = input.value;
        if (!val.trim()) return;
        // Texte collé : donnée non fiable (axe A3) : 2 Mo au plus, un objet, clés interdites
        // retirées, structure et plafonds de coût vérifiés avant de toucher au document
        const read = readUntrustedJson(val, { kind: 'document' });
        // Le détail vient du moteur JavaScript, en anglais dans tous les navigateurs (RGAA 8.7)
        if (read.code === 'unreadable')
            return refuse(
                fill(t('lab.import.parseError'), { message: { text: read.detail, lang: 'en' } })
            );
        if (read.error) return refuse(t('lab.import.refused', { reason: read.error }));
        let data = read.value;
        // Format enveloppé {"nom-preset": { ... }}
        const keys = Object.keys(data);
        const wrapped =
            keys.length === 1 &&
            isPlainObject(data[keys[0]]) &&
            !data.layers &&
            !data.options &&
            !data.seed;
        if (wrapped) data = data[keys[0]];
        const issues = documentIssues(data);
        if (issues.length)
            return refuse(t('lab.import.refused', { reason: issues.slice(0, 3).join(' ; ') }));
        setFieldError(input, error, '');

        // L'import est une retouche comme une autre : il s'annule
        this.history?.begin();
        if (wrapped) {
            const idEl = document.getElementById('p-id');
            if (idEl) idEl.value = keys[0];
        }

        this.loadDocument(data);
        this.history?.commit();
    }

    /**
     * Reflète un calque dans l'UI puis mémorise l'instantané de référence
     * utilisé par _mergeEdits pour détecter les champs modifiés.
     */
    _setOptionsToUI(o) {
        const setV = (id, val) => {
            const el = document.getElementById(id);
            if (el && val !== undefined) {
                el.value = val;
            }
        };
        const setC = (id, val) => {
            const el = document.getElementById(id);
            if (el && val !== undefined) {
                el.checked = val;
            }
        };

        setV('p-density', o.density);
        setV('p-bg', o.backgroundColor ?? '');
        if (o.backgroundColor) {
            const picker = document.getElementById('p-bg-picker');
            if (picker) picker.value = o.backgroundColor;
        }

        if (o.layoutModes) setV('p-layout', Object.keys(o.layoutModes)[0]);
        setV('p-cols', o.gridCols);
        setV('p-rows', o.gridRows);
        setV('p-rotmode', o.rotationMode);

        if (o.styles) {
            setC('p-fill', o.styles.fill);
            setC('p-outline', o.styles.outline);
            setC('p-shadow', o.styles.shadow);
            setC('p-opacity', o.styles.opacity);
        }

        if (o.sizeMultipliers) {
            setV('p-size-small', o.sizeMultipliers.small * 100);
            setV('p-size-medium', o.sizeMultipliers.medium * 100);
            setV('p-size-large', o.sizeMultipliers.large * 100);
        }

        setV('p-hue', o.baseHue ?? '');
        if (typeof o.baseHue === 'number') {
            const hp = document.getElementById('p-hue-picker');
            if (hp) hp.value = this._hueToHex(o.baseHue);
        }

        setV('p-accentcolor', o.accentColor || '');
        if (o.accentColor) {
            const ap = document.getElementById('p-accentcolor-picker');
            if (ap) ap.value = o.accentColor;
        }

        setV('p-fgcolor', o.foregroundColor || '');
        if (o.foregroundColor) {
            const fp = document.getElementById('p-fgcolor-picker');
            if (fp) fp.value = o.foregroundColor;
        }

        setV('p-rotangles', o.rotationAngles ? JSON.stringify(o.rotationAngles) : '');

        if (o.shapes) {
            SHAPE_DEFS.forEach(def => {
                const chk = document.getElementById(`sh-${def.id}`);
                if (chk) chk.checked = false;
            });
            for (const [id, shape] of Object.entries(o.shapes)) {
                const chk = document.getElementById(`sh-${id}`);
                if (chk && (shape.enabled ?? true)) {
                    // une forme citée est active sauf enabled: false
                    chk.checked = true;
                    const setP = (suffix, v) => {
                        const el = document.querySelector(`[data-shape-param="${id}-${suffix}"]`);
                        if (el && v !== undefined) el.value = v;
                    };
                    setP('usage', shape.usage);
                    setP('sizeSmall', shape.sizeSmall);
                    setP('sizeMedium', shape.sizeMedium);
                    setP('sizeLarge', shape.sizeLarge);
                }
            }
        }

        if (o.bgTexture) {
            setV('p-bgtextype', o.bgTexture.type);
            setV('p-bgtexvar', o.bgTexture.variant);
            if (o.bgTexture.opacity !== undefined) setV('p-bgtexop', o.bgTexture.opacity * 100);
            setV('p-bgtexblend', o.bgTexture.blend);
        } else {
            setV('p-bgtextype', 'none');
        }

        if (o.texture) {
            setV('p-textype', o.texture.type);
            setV('p-texvar', o.texture.variant);
            if (o.texture.opacity !== undefined) setV('p-texop', o.texture.opacity * 100);
            setV('p-texblend', o.texture.blend);
        } else {
            setV('p-textype', 'none');
        }

        ['p-density', 'p-size-small', 'p-size-medium', 'p-size-large'].forEach(id => {
            const el = document.getElementById(id);
            if (el) this._syncControls({ target: el });
        });

        const opacity = document.getElementById('p-layer-opacity');
        if (opacity && o.layerOpacity !== undefined) {
            opacity.value = Math.round(o.layerOpacity * 100);
        }
        const blend = document.getElementById('p-layer-blend');
        if (blend && o.compositeOperation) {
            blend.value = o.compositeOperation;
        }

        // Palette et transformation de la disposition (remises à zéro si absentes)
        const palette = document.getElementById('p-palette');
        if (palette) {
            const name =
                typeof o.palette === 'string'
                    ? o.palette
                    : o.palette && !o.palette.background
                      ? Object.keys(o.palette)[0]
                      : 'none';
            // Object.hasOwn : « constructor » ou « toString » ne sont pas des palettes (R1)
            palette.value = Object.hasOwn(VisualSeed.PALETTES, name) ? name : 'none';
        }
        const lt = o.layoutTransform ?? {};
        let originSel = 'center',
            ox = 0.5,
            oy = 0.5;
        if (typeof lt.origin === 'string') {
            originSel = lt.origin;
        } else if (
            lt.origin &&
            typeof lt.origin === 'object' &&
            ('x' in lt.origin || 'y' in lt.origin)
        ) {
            originSel = 'custom';
            if (typeof lt.origin.x === 'number') ox = lt.origin.x;
            if (typeof lt.origin.y === 'number') oy = lt.origin.y;
        } else if (lt.origin && typeof lt.origin === 'object') {
            originSel = Object.keys(lt.origin)[0]; // choix pondéré : on affiche la première ancre
        }
        const setRaw = (id, v) => {
            const el = document.getElementById(id);
            if (el) el.value = v;
        };
        setRaw('p-origin', originSel);
        setRaw('p-origin-x', ox);
        setRaw('p-origin-y', oy);
        setRaw('p-layout-rotation', typeof lt.rotation === 'number' ? lt.rotation : 0);
        setRaw('p-layout-scale', typeof lt.scale === 'number' ? lt.scale : 1);
        this._updateOriginFieldsState();
        // Traits et contours, grille flottante ; variation des formes, vide quand elle est absente
        // (jamais celle du calque affiché avant)
        setStrokes(o);
        for (const def of SHAPE_DEFS) {
            const el = document.getElementById(`sh-${def.id}-jitter`);
            if (el) showNumber(el, o.shapes?.[def.id]?.jitter);
        }
        // Formes du calque chargé : utilisées en premier
        this._refreshShapeCards({ sort: true });

        this._uiSnapshot = this.getOptions();
        this._refreshVariableNotes(o);
        this._ensureLayerStructure();
        this.renderLayersUI();
    }

    /**
     * Taille de l'image : ses pixels suivent la largeur et la hauteur choisies ; à l'écran,
     * elle remplit sa zone en gardant ses proportions, sans dépasser sa taille réelle.
     * Changer les pixels efface le canvas : seulement quand la taille choisie change.
     */
    resizeCanvas() {
        const cw = parseInt(document.getElementById('p-canvas-width')?.value, 10) || 1280;
        const ch = parseInt(document.getElementById('p-canvas-height')?.value, 10) || 800;
        if (this.canvas.width !== cw || this.canvas.height !== ch) {
            this.canvas.width = cw;
            this.canvas.height = ch;
            this.scheduleRedraw();
        }
        const box = this.canvas.parentElement;
        const vW = box?.clientWidth || 600;
        const vH = box?.clientHeight || 375;
        const scale = Math.min(vW / cw, vH / ch, 1);
        this.canvas.style.width = `${Math.floor(cw * scale)}px`;
        this.canvas.style.height = `${Math.floor(ch * scale)}px`;
    }

    getOptions() {
        const val = id => document.getElementById(id)?.value ?? '';
        const num = id => parseInt(document.getElementById(id)?.value, 10) || 0;
        const chk = id => document.getElementById(id)?.checked ?? false;

        const options = {
            density: num('p-density') || 12,
            layoutModes: { [val('p-layout')]: 100 },
            gridCols: num('p-cols') || 10,
            gridRows: num('p-rows') || 10,
            rotationMode: val('p-rotmode'),
            styles: {
                fill: chk('p-fill'),
                outline: chk('p-outline'),
                shadow: chk('p-shadow'),
                opacity: chk('p-opacity'),
            },
            sizeMultipliers: {
                small: num('p-size-small') / 100 || 0.5,
                medium: num('p-size-medium') / 100 || 1.0,
                large: num('p-size-large') / 100 || 1.5,
            },
            shapes: {},
        };

        // Fond vide = fond de la palette (v2) ou fond par défaut du moteur
        const bgVal = val('p-bg');
        if (bgVal) options.backgroundColor = bgVal;

        const hueVal = val('p-hue');
        if (hueVal !== '') options.baseHue = parseInt(hueVal, 10);

        const accentVal = val('p-accentcolor');
        if (accentVal) options.accentColor = accentVal;

        const fgVal = val('p-fgcolor');
        if (fgVal) options.foregroundColor = fgVal;

        const anglesStr = val('p-rotangles');
        if (anglesStr) {
            try {
                options.rotationAngles = JSON.parse(anglesStr);
            } catch {
                /* saisie en cours */
            }
        }

        SHAPE_DEFS.forEach(def => {
            if (!chk(`sh-${def.id}`)) return;
            const getP = suffix => {
                const el = document.querySelector(`[data-shape-param="${def.id}-${suffix}"]`);
                return parseInt(el?.value, 10) || 0;
            };
            options.shapes[def.id] = {
                enabled: true,
                usage: getP('usage') || 10,
                sizeSmall: getP('sizeSmall'),
                sizeMedium: getP('sizeMedium'),
                sizeLarge: getP('sizeLarge'),
            };
            const jitter = readNumber(document.getElementById(`sh-${def.id}-jitter`), JITTER_CHECK);
            if (jitter !== undefined) options.shapes[def.id].jitter = jitter;
        });

        // Traits et contours, grille flottante : seulement les champs remplis
        readStrokes(options);

        if (val('p-bgtextype') !== 'none') {
            options.bgTexture = {
                type: val('p-bgtextype'),
                variant: num('p-bgtexvar'),
                opacity: num('p-bgtexop') / 100,
                blend: val('p-bgtexblend'),
            };
        }

        const palette = val('p-palette');
        if (palette && palette !== 'none') options.palette = palette;

        const layoutTransform = {};
        const origin = val('p-origin') || 'center';
        if (origin === 'custom') {
            layoutTransform.origin = {
                x: parseFloat(val('p-origin-x')) || 0,
                y: parseFloat(val('p-origin-y')) || 0,
            };
        } else if (origin !== 'center') {
            layoutTransform.origin = origin;
        }
        const layoutRotation = parseFloat(val('p-layout-rotation')) || 0;
        if (layoutRotation) layoutTransform.rotation = layoutRotation;
        const layoutScale = parseFloat(val('p-layout-scale'));
        if (Number.isFinite(layoutScale) && layoutScale !== 1) layoutTransform.scale = layoutScale; // 0 est valide : toutes les formes au même point
        if (Object.keys(layoutTransform).length) options.layoutTransform = layoutTransform;

        if (val('p-textype') !== 'none') {
            options.texture = {
                type: val('p-textype'),
                variant: num('p-texvar'),
                opacity: num('p-texop') / 100,
                blend: val('p-texblend'),
            };
        }

        return options;
    }

    // -----------------------------------------------------------------------
    // DRAW
    // -----------------------------------------------------------------------

    draw() {
        const seed = this.currentSeed();
        this._storeActiveLayerFromUI();
        this._ensureLayerStructure();

        VisualSeed.showDebug = document.getElementById('p-show-debug')?.checked ?? false;

        const engineVersion = VisualSeed.ENGINE_VERSION;
        const presetId = document.getElementById('p-id')?.value.trim() || '';

        // Chaque calque dérive sa graine de son id
        const shapes = VisualSeed.drawLayers(this.canvas, seed, this.layers, {
            id: presetId,
            engineVersion,
        });
        bindI18n(this.canvas, c => c.setAttribute('aria-label', t('lab.canvasAlt', { seed })));
        this._showShapesCap(shapes);
        const exportData =
            this.layers.length === 1
                ? { seed, options: { engineVersion, ...this.layers[0] } }
                : {
                      engineVersion,
                      seed,
                      activeLayerIndex: this.activeLayerIndex,
                      layers: this.layers,
                  };

        const finalOutput = presetId ? { [presetId]: exportData } : exportData;
        this.jsonPanel.textContent = JSON.stringify(finalOutput, null, 2);

        this.generatorPanel?.onDocumentChanged({
            engineVersion,
            layers: structuredClone(this.layers),
        });
    }

    /**
     * Plafond de formes (engine/limits.js) : note sous l'image quand le moteur s'est arrêté
     * avant la fin, reliée à l'image (aria-describedby) et annoncée quand elle apparaît
     * (pas à chaque mouvement d'un curseur).
     */
    _showShapesCap({ requested = 0, drawn = 0 } = {}) {
        const note = document.getElementById('shapes-capped');
        if (!note) return;
        const capped = requested > drawn;
        if (capped) {
            const fmt = n => n.toLocaleString(getLocale());
            bindI18n(note, el => {
                el.textContent = t('lab.shapesCapped', {
                    requested: fmt(requested),
                    max: fmt(drawn),
                });
            });
            if (note.hidden) announce(note.textContent);
            this.canvas.setAttribute('aria-describedby', 'shapes-capped');
        } else {
            this.canvas.removeAttribute('aria-describedby');
        }
        note.hidden = !capped;
    }
}

document.addEventListener('DOMContentLoaded', () => new LabController());
