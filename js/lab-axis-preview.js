/**
 * lab-axis-preview.js — Aperçu en direct d'un axe du générateur, sous l'image du Labo.
 *
 * Chaque vignette montre « base + cette valeur » avec la graine courante : exactement
 * ce que le Labo affiche quand on édite la valeur. La bande suit l'axe en cours
 * d'édition ; un menu permet d'en regarder un autre. Cliquer sur une vignette
 * ouvre la valeur dans le Labo (axes à variantes). La bande est un onglet sous l'image, à
 * côté du JSON ; elle se met au premier plan quand un générateur reçoit son premier axe.
 *
 * Dans la vue « Combinaison », chaque vignette montre la combinaison affichée avec cette
 * valeur pour l'axe regardé (les autres axes restent ce qu'ils sont) ; la première est
 * « tirée par la graine » au lieu de la base. Un clic choisit la valeur, sans quitter la vue.
 *
 * Langues : la bande est redessinée à chaque changement de langue de l'interface. Les noms
 * d'axes et de valeurs sont des textes d'auteur : leur traduction dans la langue de
 * l'interface si elle existe, sinon l'original, marqué de sa langue quand elle diffère.
 * Les valeurs d'un axe de palette s'affichent avec le nom traduit des palettes.
 */

import { VisualSeed } from './VisualSeed.js';
import { applyAxisValue, axisSamples, isPaletteAxis, generatorText } from './generator.js';
import { paletteName } from './generator-view.js';
import { t, getLocale } from './i18n.js';
import { selectTab } from './lab-layout.js';
import { combinationLayers, drawnValues } from './lab-combination.js';

const THUMB = [192, 120];

const esc = s =>
    String(s ?? '').replace(
        /[&<>"]/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
    );

export class AxisPreview {
    constructor(panel) {
        this.panel = panel;
        this.root = document.getElementById('axis-preview');
        this.selected = null;
        this.followed = null;
        this.hadAxes = false;
        this._timer = null;
        if (!this.root) return;

        this.root.addEventListener('change', e => {
            if (e.target.dataset.role !== 'axis') return;
            this.selected = e.target.value;
            this.render();
        });
        this.root.addEventListener('click', e => {
            const fig = e.target.closest('figure[data-value]');
            if (!fig || !this.panel.gen) return;
            const name = this._axisName();
            if (this.panel.mode.type === 'combination') {
                // Vue « Combinaison » : la valeur est choisie pour cet axe, les autres restent
                return this.panel.setCombinationValue(
                    name,
                    fig.dataset.drawn === '1' ? null : fig.dataset.value
                );
            }
            if (fig.dataset.base === '1') return this.panel._switch({ type: 'base' });
            const axis = this.panel.gen.axes[name];
            if (axis?.values === undefined) {
                // Axe continu : on affiche la valeur (pas de variante à éditer)
                return this.panel.showContinuousValue(name, Number(fig.dataset.value));
            }
            this.panel._switch({ type: 'value', axis: name, value: fig.dataset.value });
        });
        window.addEventListener('localechange', () => this.render());
    }

    /** Rendu différé : les retouches du Labo s'enchaînent vite. */
    schedule() {
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.render(), 150);
    }

    _axisName() {
        const { gen, mode } = this.panel;
        // Quand on se met à éditer une valeur, la bande suit son axe
        const key = mode.type === 'value' ? `${mode.axis}` : null;
        if (key && key !== this.followed) this.selected = mode.axis;
        this.followed = key;
        const names = Object.keys(gen.axes);
        return names.includes(this.selected) ? this.selected : names[0];
    }

    render() {
        if (!this.root) return;
        // La bande est refaite : le focus clavier revient au même élément (menu ou vignette)
        const focused = this.root.contains(document.activeElement) ? document.activeElement : null;
        const thumbKey = f =>
            f ? `${f.dataset.base ?? ''}|${f.dataset.drawn ?? ''}|${f.dataset.value}` : null;
        const onSelect = focused?.dataset.role === 'axis';
        const thumb = thumbKey(focused?.closest('figure[data-value]'));
        this._render();
        if (onSelect) this.root.querySelector('[data-role="axis"]')?.focus();
        else if (thumb !== null)
            [...this.root.querySelectorAll('figure[data-value]')]
                .find(f => thumbKey(f) === thumb)
                ?.querySelector('button')
                ?.focus();
    }

    _render() {
        const gen = this.panel.gen;
        const names = gen ? Object.keys(gen.axes ?? {}) : [];
        if (!names.length) {
            this.hadAxes = false;
            this.root.innerHTML = `<p class="axis-preview-empty">${esc(t('lab.tabs.axisEmpty'))}</p>`;
            return;
        }
        // Premier axe d'un générateur (ou générateur ouvert) : l'onglet passe au premier plan
        if (!this.hadAxes) {
            this.hadAxes = true;
            selectTab('axis');
        }

        const name = this._axisName();
        const axis = gen.axes[name];
        const isVariant = axis.values !== undefined;
        const mode = this.panel.mode;
        const seed = this.panel.lab?.currentSeed?.() ?? 'apercu';
        const samples = axisSamples(axis);
        const target = axis.targets?.[0];
        const currentContinuous = target
            ? target.path.split('.').reduce(
                  (o, k) => o?.[k],
                  gen.layers.find(l => l.id === target.layer)
              )
            : undefined;

        // Textes d'auteur : traduits s'ils l'ont été, sinon marqués de leur langue quand elle diffère
        const locale = getLocale();
        const foreign = lang => (lang && lang !== locale ? lang : null);
        const langAttr = lang => (foreign(lang) ? ` lang="${esc(lang)}"` : '');
        const label = n => generatorText(gen, ['axes', n, 'label']);
        const palette = isVariant && isPaletteAxis(gen, name);
        const valueText = v =>
            palette
                ? { text: paletteName(v), lang: null }
                : generatorText(gen, ['axes', name, 'values', v]);
        const combo = mode.type === 'combination';
        const hint = combo
            ? t('axisPreview.combinationHint', { count: samples.length })
            : isVariant
              ? t('axisPreview.variantsHint', { count: samples.length })
              : t('axisPreview.continuousHint', {
                    count: samples.length,
                    min: axis.range.min,
                    max: axis.range.max,
                });

        this.root.innerHTML = `
            <div class="axis-preview-head">
                <label for="axis-preview-axis">${esc(t('axisPreview.axis'))}</label>
                <select id="axis-preview-axis" data-role="axis">${names
                    .map(n => {
                        const { text, lang } = label(n);
                        return `<option value="${esc(n)}" ${n === name ? 'selected' : ''}${langAttr(lang)}>${esc(text)}</option>`;
                    })
                    .join('')}</select>
                <span class="axis-preview-hint">${esc(hint)}</span>
            </div>
            <div class="axis-preview-strip${combo ? ' combination' : ''}"></div>`;

        const strip = this.root.querySelector('.axis-preview-strip');
        // caption : { text, lang } (lang null = langue de l'interface)
        const thumb = (
            caption,
            layers,
            { value, base = false, drawn = false, drawnText = '', editing = false }
        ) => {
            const fig = document.createElement('figure');
            fig.dataset.value = String(value);
            if (base) fig.dataset.base = '1';
            if (drawn) fig.dataset.drawn = '1';
            fig.className = [base && 'base-thumb', drawn && 'drawn-thumb', editing && 'editing']
                .filter(Boolean)
                .join(' ');
            const canvas = Object.assign(document.createElement('canvas'), {
                width: THUMB[0],
                height: THUMB[1],
            });
            canvas.setAttribute('aria-hidden', 'true'); // la légende dit la valeur
            VisualSeed.render(canvas, seed, { engineVersion: 2, layers });
            const cap = document.createElement('figcaption');
            cap.textContent = caption.text;
            cap.id = `axis-thumb-${strip.children.length}`;
            if (foreign(caption.lang)) cap.lang = caption.lang;
            // L'image est un bouton nommé par la légende (RGAA 7.1) ; aria-pressed : valeur affichée
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'thumb-btn';
            button.setAttribute('aria-labelledby', cap.id);
            button.setAttribute('aria-pressed', String(editing));
            button.append(canvas);
            fig.append(button, cap);
            fig.title = base
                ? t('axisPreview.baseTitle')
                : drawn
                  ? t('axisPreview.drawnTitle', { axis: label(name).text, value: drawnText })
                  : `${label(name).text} = ${caption.text}`;
            strip.append(fig);
        };

        if (combo) {
            // Les autres axes restent ceux de la combinaison affichée
            const others = { ...mode.axes };
            delete others[name];
            const drawnText = valueText(drawnValues(gen, seed)[name]).text;
            thumb(
                { text: t('axisPreview.drawn', { value: drawnText }), lang: null },
                combinationLayers(gen, seed, others),
                { value: '', drawn: true, drawnText, editing: !Object.hasOwn(mode.axes, name) }
            );
            for (const v of samples) {
                const editing =
                    Object.hasOwn(mode.axes, name) && String(mode.axes[name]) === String(v);
                thumb(valueText(v), combinationLayers(gen, seed, { ...others, [name]: v }), {
                    value: v,
                    editing,
                });
            }
            return;
        }

        if (isVariant) {
            thumb({ text: t('axisPreview.base'), lang: null }, structuredClone(gen.layers), {
                value: '',
                base: true,
                editing: mode.type === 'base',
            });
        }
        for (const v of samples) {
            const layers = applyAxisValue(gen, structuredClone(gen.layers), name, v);
            // Valeur affichée : la valeur ouverte (variantes) ou celle du champ ciblé dans la base (continu)
            const editing = isVariant
                ? mode.type === 'value' && mode.axis === name && String(mode.value) === String(v)
                : mode.type === 'base' &&
                  typeof currentContinuous === 'number' &&
                  Math.abs(currentContinuous - v) < 1e-9;
            thumb(valueText(v), layers, { value: v, editing });
        }
    }
}
