/**
 * lab-export.js — « Exporter l'image » du Labo.
 *
 * Exporte l'image affichée (la base, ou la valeur d'axe en cours d'édition), avec la graine
 * courante, à la taille du Labo (choix par défaut), dans un des formats de l'agrandissement
 * des galeries ou à une taille sur mesure ; en PNG, ou en SVG avec ou sans textures. Un
 * aperçu montre la composition dans le format choisi : les formes suivent la taille de
 * l'image. Fichier : <identifiant du générateur, sinon nom du document>-<graine>-<l>x<h>.
 *
 * Fenêtre modale (<dialog>, showModal) : nommée par son titre, décrite par son aide, focus sur
 * le premier champ à l'ouverture et retour sur le bouton qui l'a ouverte. Les choix (format,
 * fichier, textures, taille sur mesure) sont gardés dans le navigateur.
 */

import { VisualSeed } from './VisualSeed.js';
import { usesTextures } from './generator.js';
import {
    EXPORT_FORMATS,
    MAX_EXPORT_SIZE,
    previewSize,
    parseSize,
    exportFileName,
} from './generator-view.js';
import { t, bindI18n } from './i18n.js';

const SETTINGS_KEY = 'visualseed:lab-export';
const PREVIEW_MAX = 360;

const store = {
    get() {
        try {
            return JSON.parse(localStorage.getItem(SETTINGS_KEY)) ?? {};
        } catch {
            return {};
        }
    },
    set(value) {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));
        } catch {
            /* stockage indisponible */
        }
    },
};

/** Option de liste dont le texte suit la langue de l'interface. */
function option(value, fn) {
    const opt = document.createElement('option');
    opt.value = value;
    return bindI18n(opt, fn);
}

export class LabExport {
    constructor(lab) {
        this.lab = lab;
        const $ = id => document.getElementById(id);
        this.dialog = $('export-dialog');
        this.opener = $('export-image');
        if (!this.dialog || !this.opener) return;
        this.help = $('export-help');
        this.format = $('export-format');
        this.custom = $('export-custom');
        this.sizes = [$('export-width'), $('export-height')];
        this.sizeHelp = $('export-size-help');
        this.types = [...this.dialog.querySelectorAll('input[name="export-type"]')];
        this.texturesField = $('export-textures-field');
        this.textures = $('export-textures');
        this.preview = $('export-preview');
        this.status = $('export-status');
        this.download = $('export-download');
        this.busy = false;
        this._statusTimer = null;
        this._previewTimer = null;

        // Taille du Labo (texte calculé), formats de l'agrandissement, sur mesure
        this.format.replaceChildren(
            option('lab', o => (o.textContent = t('lab.export.formatLab', this._labSize()))),
            ...[...EXPORT_FORMATS, { id: 'custom' }].map(f =>
                option(f.id, o => (o.textContent = t(`zoom.formats.${f.id}`)))
            )
        );
        const saved = store.get();
        if ([...this.format.options].some(o => o.value === saved.format))
            this.format.value = saved.format;
        if (saved.type === 'svg') this.types.find(input => input.value === 'svg').checked = true;
        if (saved.textures === false) this.textures.checked = false;
        this.sizes[0].value = saved.width ?? '';
        this.sizes[1].value = saved.height ?? '';
        this.custom.hidden = this.format.value !== 'custom';

        this.opener.addEventListener('click', () => this.open());
        this.format.addEventListener('change', () => {
            if (this.format.value === 'custom' && this.custom.hidden) {
                // Sur mesure : les champs partent de la taille affichée jusque-là
                const size = this._sizeOf(this._previous) ?? this._labSize();
                this.sizes[0].value = size.width;
                this.sizes[1].value = size.height;
            }
            this.custom.hidden = this.format.value !== 'custom';
            this._previous = this.format.value;
            this._save();
            this._redraw();
        });
        for (const input of this.sizes)
            input.addEventListener('input', () => {
                this._save();
                clearTimeout(this._previewTimer);
                this._previewTimer = setTimeout(() => this._redraw(), 200);
            });
        for (const input of this.types)
            input.addEventListener('change', () => {
                this._save();
                this._showType();
            });
        this.textures.addEventListener('change', () => this._save());
        this.download.addEventListener('click', () => this._export());
        document.getElementById('export-close')?.addEventListener('click', () => this.close());
        // Échap : l'événement cancel arrive tout de suite (close attend le rendu suivant)
        this.dialog.addEventListener('cancel', e => {
            e.preventDefault();
            this.close();
        });
        // Le texte d'aide et le bouton suivent la langue de l'interface
        bindI18n(this.help, p => {
            p.textContent = this.seed ? t('lab.export.help', { seed: this.seed }) : '';
        });
        bindI18n(this.download, b => {
            b.textContent = t('zoom.download', { type: this._type().toUpperCase() });
        });
    }

    /** Taille de l'image du Labo (barre d'outils). */
    _labSize() {
        const num = id => parseInt(document.getElementById(id)?.value, 10);
        return { width: num('p-canvas-width') || 1280, height: num('p-canvas-height') || 800 };
    }

    /** Taille d'un format (null : taille sur mesure incorrecte). */
    _sizeOf(id) {
        if (id === 'lab') return this._labSize();
        const format = EXPORT_FORMATS.find(f => f.id === id);
        if (format) return { width: format.width, height: format.height };
        if (id !== 'custom') return null;
        const [width, height] = this.sizes.map(input => parseSize(input.value));
        return width && height ? { width, height } : null;
    }

    _type() {
        return this.types.find(input => input.checked)?.value ?? 'png';
    }

    _save() {
        store.set({
            format: this.format.value,
            type: this._type(),
            textures: this.textures.checked,
            width: this.sizes[0].value,
            height: this.sizes[1].value,
        });
    }

    /** Ouvre la fenêtre sur l'image affichée à cet instant (calques et graine figés). */
    open() {
        this.doc = this.lab.getDocument();
        this.seed = this.doc.seed;
        this.docName = document.getElementById('p-id')?.value.trim() ?? '';
        this.name = this.lab.generatorPanel?.gen?.id || this.docName || 'visualseed';
        this.format.options[0].textContent = t('lab.export.formatLab', this._labSize());
        this.help.textContent = t('lab.export.help', { seed: this.seed });
        this._previous = this.format.value;
        this._announce(null);
        this._showType();
        this._redraw();
        this.dialog.showModal();
        this.format.focus();
    }

    close() {
        if (this.dialog.open) this.dialog.close();
        this.opener.focus();
    }

    /** Bouton nommé d'après le type de fichier ; la case des textures suit le SVG. */
    _showType() {
        this.download.textContent = t('zoom.download', { type: this._type().toUpperCase() });
        this.texturesField.hidden = !(this._type() === 'svg' && usesTextures(this.doc ?? {}));
    }

    /** Dimensions saisies : aide, ou message d'erreur relié au champ fautif (RGAA 11.10). */
    _checkSizes() {
        let wrong = false;
        for (const input of this.sizes) {
            const bad = !this.custom.hidden && parseSize(input.value) === null;
            if (bad) input.setAttribute('aria-invalid', 'true');
            else input.removeAttribute('aria-invalid');
            wrong ||= bad;
        }
        this.sizeHelp.classList.toggle('error', wrong);
        this.sizeHelp.textContent = t(wrong ? 'zoom.sizeInvalid' : 'zoom.sizeHelp', {
            max: MAX_EXPORT_SIZE,
        });
        return !wrong;
    }

    /** Aperçu de l'image exportée : mêmes proportions, côté le plus long à 360 px. */
    _redraw() {
        if (!this.doc) return;
        this._checkSizes();
        const size = this._sizeOf(this.format.value);
        if (!size) return;
        [this.preview.width, this.preview.height] = previewSize(
            size.width,
            size.height,
            PREVIEW_MAX
        );
        this._draw(this.preview);
        bindI18n(this.preview, c => c.setAttribute('aria-label', t('lab.export.previewAlt', size)));
    }

    /** Dessine le document figé à l'ouverture, comme le Labo (nom du document compris). */
    _draw(canvas) {
        VisualSeed.drawLayers(canvas, this.seed, this.doc.layers, {
            id: this.docName,
            engineVersion: this.doc.engineVersion,
        });
    }

    /** Message d'état annoncé (critère 7.5) : vidé puis rempli, pour être annoncé à chaque fois. */
    _announce(key, params = null, clearAfter = 0) {
        clearTimeout(this._statusTimer);
        this.status.textContent = '';
        if (!key) return;
        this._statusTimer = setTimeout(() => {
            this.status.textContent = t(key, params ?? {});
            if (clearAfter) this._statusTimer = setTimeout(() => this._announce(null), clearAfter);
        }, 100);
    }

    /**
     * Export à la taille choisie : PNG dessiné dans un <canvas> de la page (non affiché), ou
     * SVG. « Préparation de l'image… » puis le nom du fichier sont annoncés.
     */
    async _export() {
        if (this.busy) return;
        clearTimeout(this._previewTimer);
        this._redraw();
        const size = this._sizeOf(this.format.value);
        if (!size) {
            this.sizes.find(input => input.getAttribute('aria-invalid'))?.focus();
            return;
        }
        const type = this._type();
        const file = exportFileName({ id: this.name }, this.seed, size.width, size.height, type);
        this.busy = true;
        this.download.setAttribute('aria-disabled', 'true');
        this._announce('zoom.preparing');
        // Le message s'affiche avant le calcul, qui occupe la page (grands formats)
        await new Promise(resolve => setTimeout(resolve, 150));
        try {
            let blob;
            if (type === 'svg') {
                const svg = VisualSeed.renderSVG(
                    this.seed,
                    { ...this.doc, id: this.docName },
                    {
                        ...size,
                        title: t('card.altNoAxes', { title: this.name, seed: this.seed }),
                        textures: this.texturesField.hidden || this.textures.checked,
                    }
                );
                blob = new Blob([svg], { type: 'image/svg+xml' });
            } else {
                const canvas = Object.assign(document.createElement('canvas'), size);
                this._draw(canvas);
                blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
                if (!blob) throw new Error('toBlob');
            }
            const href = URL.createObjectURL(blob);
            const a = Object.assign(document.createElement('a'), { download: file, href });
            a.click();
            setTimeout(() => URL.revokeObjectURL(href), 60000);
            this._announce('zoom.downloaded', { file }, 8000);
        } catch {
            this._announce('zoom.exportFailed');
        } finally {
            this.busy = false;
            this.download.removeAttribute('aria-disabled');
        }
    }
}
