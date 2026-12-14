/**
 * lab-history.js — Annuler / Rétablir dans le Labo.
 *
 * Un seul historique pour l'image et le générateur. Chaque pas est une photographie du
 * contenu : calques, graine, taille de l'image, nom du document, case « Afficher le nom »,
 * et le générateur ouvert (axes, valeurs, vitrine, textes, traductions). Les retouches
 * rapprochées (curseur que l'on fait glisser, saisie dans un champ) forment un seul pas,
 * enregistré GROUP_DELAY ms après la dernière ; une action par bouton (ajouter un calque, un
 * axe, une valeur…) ferme le groupe en cours et forme son propre pas. Au plus HISTORY_LIMIT pas.
 *
 * Changer de calque actif ou de valeur d'axe ouverte n'est pas un pas : c'est la
 * « navigation ». Chaque pas garde la navigation de son moment : annuler remet le calque
 * actif et le mode (base, valeur, libre) d'avant la retouche annulée ; rétablir, ceux du
 * moment où elle a été faite.
 *
 * Ne s'annulent pas : largeur des colonnes, sections repliées, onglet, langue, réglages
 * d'export. Ouvrir ou fermer un générateur remet l'historique à zéro (reset).
 *
 * Raccourcis : Ctrl+Z (annuler), Ctrl+Y et Ctrl+Maj+Z (rétablir), ⌘ au lieu de Ctrl sur Mac.
 * Dans un champ de saisie (texte, nombre, zone de texte), Ctrl+Z reste celui du navigateur ;
 * fenêtre ouverte (export, traductions) : aucun raccourci.
 */

import { t, bindI18n } from './i18n.js';
import { cleanCombination } from './lab-combination.js';

export const HISTORY_LIMIT = 100;
export const GROUP_DELAY = 500;

/** Champs où Ctrl+Z annule la saisie (comportement du navigateur). */
const TEXT_INPUTS = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);
const isTextEntry = el =>
    !!el &&
    (el.tagName === 'TEXTAREA' ||
        (el.tagName === 'INPUT' && TEXT_INPUTS.has(el.type)) ||
        el.isContentEditable === true);

const isMac = () =>
    /mac|iphone|ipad/i.test(globalThis.navigator?.userAgentData?.platform ?? navigator.platform);

const sameMode = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Désigne un élément du panneau Générateur, redessiné à la restauration. */
export const focusKey = el =>
    ['action', 'field', 'axis', 'value', 'index'].map(k => el.dataset?.[k] ?? '').join('|');

export class LabHistory {
    constructor(lab, { limit = HISTORY_LIMIT, delay = GROUP_DELAY } = {}) {
        this.lab = lab;
        this.limit = limit;
        this.delay = delay;
        this.states = [];
        this.index = -1;
        this._timer = null;
        this._restoring = false;
        this._statusTimer = null;
        const $ = id => document.getElementById(id);
        this.undoButton = $('history-undo');
        this.redoButton = $('history-redo');
        this.status = $('history-status');

        const mac = isMac();
        const names = [
            [this.undoButton, 'undo', mac ? 'Meta+Z' : 'Control+Z', mac ? '⌘Z' : 'Ctrl+Z'],
            [
                this.redoButton,
                'redo',
                mac ? 'Meta+Shift+Z Meta+Y' : 'Control+Y Control+Shift+Z',
                mac ? '⇧⌘Z' : 'Ctrl+Y',
            ],
        ];
        for (const [button, name, shortcuts, keys] of names) {
            if (!button) continue;
            button.setAttribute('aria-keyshortcuts', shortcuts);
            bindI18n(button, b => {
                b.setAttribute('aria-label', t(`lab.history.${name}Name`));
                b.title = t(`lab.history.${name}Title`, { keys });
            });
            button.addEventListener('click', () => (name === 'undo' ? this.undo() : this.redo()));
        }
        document.addEventListener('keydown', e => this._onKey(e));
        this.reset();
    }

    // -----------------------------------------------------------------------
    // ENREGISTREMENT
    // -----------------------------------------------------------------------

    /** Retouche continue (curseur, saisie) : un pas après `delay` ms sans nouvelle retouche. */
    touch() {
        if (this._restoring) return;
        if (!this._timer) this._markNav();
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.commit(), this.delay);
        this._refresh();
    }

    /** Avant une action par bouton : ferme le groupe en cours, retient la navigation. */
    begin() {
        if (this._restoring) return;
        this.flush();
        this._markNav();
    }

    /** Enregistre un pas tout de suite (après une action), sauf si rien n'a changé. */
    commit() {
        clearTimeout(this._timer);
        this._timer = null;
        if (this._restoring) return;
        const state = this._capture();
        if (this.states[this.index]?.content !== state.content) {
            this.states.splice(this.index + 1);
            this.states.push(state);
            if (this.states.length > this.limit + 1) this.states.shift();
            this.index = this.states.length - 1;
        }
        this._refresh();
    }

    /** Enregistre le groupe en cours, s'il y en a un (avant une navigation). */
    flush() {
        if (this._timer) this.commit();
    }

    /** Historique vidé : l'état actuel devient le point de départ. */
    reset() {
        clearTimeout(this._timer);
        this._timer = null;
        this.states = [this._capture()];
        this.index = 0;
        this._refresh();
    }

    canUndo() {
        return this.index > 0 || !!this._timer;
    }

    canRedo() {
        return !this._timer && this.index < this.states.length - 1;
    }

    // -----------------------------------------------------------------------
    // ANNULER / RÉTABLIR
    // -----------------------------------------------------------------------

    undo() {
        this.flush();
        if (this.index <= 0) return this._announce('nothingToUndo');
        this.index--;
        const state = this.states[this.index];
        this._restore(state, state.nav);
        this._announce('undone');
    }

    redo() {
        this.flush();
        if (this.index >= this.states.length - 1) return this._announce('nothingToRedo');
        this.index++;
        const state = this.states[this.index];
        this._restore(state, state.commitNav);
        this._announce('redone');
    }

    _onKey(e) {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        const key = e.key?.toLowerCase();
        const redo = (key === 'y' && !e.shiftKey) || (key === 'z' && e.shiftKey);
        if (key !== 'z' && !redo) return;
        if (isTextEntry(e.target) || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        if (redo) this.redo();
        else this.undo();
    }

    // -----------------------------------------------------------------------
    // PHOTOGRAPHIE ET RESTAURATION
    // -----------------------------------------------------------------------

    /** Calque actif et mode du panneau Générateur. */
    _nav() {
        const panel = this.lab.generatorPanel;
        return {
            active: this.lab.activeLayerIndex,
            mode: panel?.gen ? structuredClone(panel.mode) : null,
        };
    }

    /** Le pas en cours retient la navigation de l'instant, juste avant une retouche. */
    _markNav() {
        const top = this.states[this.index];
        if (top) top.nav = this._nav();
    }

    /**
     * Contenu du Labo, sous forme de texte JSON (comparé au pas précédent, relu à la
     * restauration). Le rendu en attente est fait d'abord : il enregistre le calque actif et,
     * en mode Générateur, la base ou le patch de la valeur ouverte. La taille est celle de
     * l'image (appliquée à la validation du champ), pas une saisie en cours (« 12 » pour 1280).
     */
    _capture() {
        const lab = this.lab;
        lab.flushRedraw();
        lab._storeActiveLayerFromUI();
        const field = id => document.getElementById(id);
        const content = JSON.stringify({
            layers: lab.layers,
            seed: field('p-seed')?.value ?? '',
            width: lab.canvas.width,
            height: lab.canvas.height,
            docId: field('p-id')?.value ?? '',
            showDebug: field('p-show-debug')?.checked ?? false,
            gen: lab.generatorPanel?.gen ?? null,
        });
        const nav = this._nav();
        return { content, nav, commitNav: structuredClone(nav) };
    }

    /**
     * Remet un état sans créer de pas. En mode Générateur (base ou valeur), le Labo montre la
     * vue du générateur restauré pour ce mode ; les calques photographiés ne sont repris tels
     * quels que dans le mode où ils ont été photographiés (ou en mode libre). La vue
     * « Combinaison » est toujours recalculée : elle dépend de la graine et du générateur.
     */
    _restore(state, nav) {
        const lab = this.lab;
        const panel = lab.generatorPanel;
        const data = JSON.parse(state.content);
        const focused = document.activeElement;
        const inPanel = panel?.root?.contains(focused) ? focusKey(focused) : null;
        this._restoring = true;
        try {
            const field = id => document.getElementById(id);
            for (const [id, value] of [
                ['p-seed', data.seed],
                ['p-canvas-width', data.width],
                ['p-canvas-height', data.height],
                ['p-id', data.docId],
            ]) {
                if (field(id)) field(id).value = value;
            }
            if (field('p-show-debug')) field('p-show-debug').checked = data.showDebug;
            lab.resizeCanvas();

            let layers = data.layers;
            if (panel) {
                panel.gen = data.gen;
                panel.mode = data.gen ? this._validMode(data.gen, nav?.mode) : { type: 'base' };
                panel.notice = null;
                panel.warnings = [];
                if (
                    data.gen &&
                    panel.mode.type !== 'free' &&
                    (panel.mode.type === 'combination' ||
                        !sameMode(panel.mode, state.commitNav.mode))
                )
                    layers = panel._viewLayers(panel.mode);
            }
            const active = Math.max(0, Math.min(nav?.active ?? 0, layers.length - 1));
            lab.loadDocument({ layers, activeLayerIndex: active });
            if (panel) {
                panel._persist();
                // Les saisies pas encore validées (nom d'un nouvel axe…) restent
                panel._renderKeepingInput();
            }
        } finally {
            this._restoring = false;
        }
        this._refresh();
        this._keepFocus(focused, inPanel);
    }

    /**
     * Une valeur d'axe disparue (axe ou valeur supprimés) ramène à la base ; dans une
     * combinaison, l'axe disparu est retiré (tiré par la graine), comme l'image de vitrine.
     */
    _validMode(gen, mode) {
        if (!mode) return { type: 'base' };
        if (mode.type === 'combination') return cleanCombination(gen, mode);
        if (mode.type !== 'value') return structuredClone(mode);
        const values = gen.axes?.[mode.axis]?.values;
        return values && Object.hasOwn(values, mode.value)
            ? structuredClone(mode)
            : { type: 'base' };
    }

    /**
     * Le focus reste où il était : sur le même élément s'il existe encore (les cartes de
     * formes sont réordonnées, le panneau Générateur redessiné), sinon sur le bouton
     * « Annuler ».
     */
    _keepFocus(focused, inPanel) {
        if (!focused || focused === document.body) return;
        let target = focused.isConnected ? focused : null;
        if (!target && inPanel !== null) {
            target = [
                ...(this.lab.generatorPanel?.root?.querySelectorAll(
                    '[data-action], [data-field]'
                ) ?? []),
            ].find(el => focusKey(el) === inPanel);
        }
        target ??= this.undoButton;
        if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    }

    // -----------------------------------------------------------------------
    // BOUTONS ET ANNONCES
    // -----------------------------------------------------------------------

    /** aria-disabled (et non disabled) : le focus reste sur un bouton arrivé en bout d'historique. */
    _refresh() {
        this.undoButton?.setAttribute('aria-disabled', String(!this.canUndo()));
        this.redoButton?.setAttribute('aria-disabled', String(!this.canRedo()));
    }

    /** Message annoncé (critère 7.5) : vidé puis rempli, pour être annoncé à chaque fois. */
    _announce(key) {
        if (!this.status) return;
        clearTimeout(this._statusTimer);
        this.status.textContent = '';
        this._statusTimer = setTimeout(() => {
            this.status.textContent = t(`lab.history.${key}`);
        }, 100);
    }
}
