/**
 * lab-layout.js — Disposition du Labo en trois zones : calques et générateur à gauche, image
 * au centre, réglages du calque actif à droite.
 *
 * - Largeur des deux colonnes : poignées entre les zones (souris ; clavier : flèches, Maj +
 *   flèches pour un grand pas, Début et Fin ; double clic : largeur par défaut). La zone de
 *   l'image garde toujours au moins CENTER_MIN pixels.
 * - Sections repliables : bouton dans le titre (aria-expanded, aria-controls), ouvertes par
 *   défaut.
 * - Sous l'image : onglets « Aperçu de l'axe » et « JSON » (flèches, Début, Fin), panneau
 *   repliable.
 *
 * Ces états sont gardés dans le navigateur ; sans stockage (navigation privée…), la page
 * marche avec les valeurs par défaut.
 */

import { t, bindI18n } from './i18n.js';

const KEYS = {
    widths: 'visualseed:lab-widths',
    sections: 'visualseed:lab-sections',
    tab: 'visualseed:lab-tab',
    bottom: 'visualseed:lab-bottom-collapsed',
};

/** Bornes de largeur des colonnes, en pixels. */
export const COLUMN_LIMITS = { left: [240, 560], right: [280, 600] };
/** Largeur minimale laissée à la zone de l'image. */
export const CENTER_MIN = 360;
const KEY_STEP = 16;

/**
 * Largeurs par défaut : 320 et 360 px à partir de 1400 px de fenêtre, plus étroites en
 * dessous pour laisser de la place à l'image (environ 290 et 330 px en 1280).
 */
export function defaultWidths(viewport = globalThis.innerWidth || 1440) {
    const within = (side, w) =>
        Math.round(Math.max(COLUMN_LIMITS[side][0], Math.min(w, side === 'left' ? 320 : 360)));
    return { left: within('left', viewport * 0.23), right: within('right', viewport * 0.26) };
}

const store = {
    get(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        } catch {
            return null;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch {
            /* stockage indisponible */
        }
    },
};

/**
 * Événement envoyé sur window après chaque changement de disposition (colonnes, sections,
 * onglets, panneau du bas) : l'image recalcule sa taille aussitôt, sans attendre le
 * ResizeObserver (qui reste là pour la fenêtre et le reste).
 */
export const LAYOUT_EVENT = 'lablayoutchange';
const changed = () => window.dispatchEvent(new Event(LAYOUT_EVENT));

let tabsApi = null;

/** Affiche l'onglet `name` (« axis » ou « json ») sous l'image, et rouvre le panneau. */
export function selectTab(name) {
    tabsApi?.select(name);
}

/** Met en place les colonnes, les sections et les onglets du Labo. */
export function initLayout(root = document) {
    const main = root.querySelector('.lab-layout');
    if (main) initColumns(main);
    initSections(root);
    tabsApi = initTabs(root);
}

function initColumns(main) {
    const saved = store.get(KEYS.widths) ?? {};
    const initial = defaultWidths();
    const widths = {
        left: Number.isFinite(saved.left) ? saved.left : initial.left,
        right: Number.isFinite(saved.right) ? saved.right : initial.right,
    };
    const splitters = [...main.querySelectorAll('.splitter[data-side]')];

    // Largeur maximale d'une colonne pour que l'image garde CENTER_MIN
    const room = side => {
        const other = side === 'left' ? widths.right : widths.left;
        const handles = splitters.reduce((sum, el) => sum + el.offsetWidth, 0);
        return main.clientWidth - handles - other - CENTER_MIN;
    };
    const maxOf = side =>
        Math.max(COLUMN_LIMITS[side][0], Math.min(COLUMN_LIMITS[side][1], room(side)));
    const clamp = (side, w) =>
        Math.round(Math.max(COLUMN_LIMITS[side][0], Math.min(maxOf(side), w)));

    const apply = () => {
        for (const side of ['left', 'right']) {
            widths[side] = clamp(side, widths[side]);
            main.style.setProperty(`--${side}-w`, `${widths[side]}px`);
        }
        for (const el of splitters) {
            const side = el.dataset.side;
            el.setAttribute('aria-valuemin', String(COLUMN_LIMITS[side][0]));
            el.setAttribute('aria-valuemax', String(maxOf(side)));
            el.setAttribute('aria-valuenow', String(widths[side]));
            el.setAttribute('aria-valuetext', t('lab.split.value', { width: widths[side] }));
        }
        changed();
    };
    const save = () => store.set(KEYS.widths, widths);

    for (const el of splitters) {
        const side = el.dataset.side;
        el.addEventListener('pointerdown', e => {
            if (e.button !== 0) return;
            e.preventDefault();
            el.focus();
            el.setPointerCapture?.(e.pointerId);
            el.classList.add('dragging');
            const box = main.getBoundingClientRect();
            const half = el.offsetWidth / 2;
            const move = ev => {
                widths[side] =
                    side === 'left' ? ev.clientX - box.left - half : box.right - ev.clientX - half;
                apply();
            };
            const end = () => {
                el.classList.remove('dragging');
                el.removeEventListener('pointermove', move);
                el.removeEventListener('pointerup', end);
                el.removeEventListener('pointercancel', end);
                save();
            };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', end);
            el.addEventListener('pointercancel', end);
        });
        el.addEventListener('keydown', e => {
            // Les flèches déplacent la poignée : vers la droite, la colonne de gauche s'élargit
            const grow =
                side === 'left'
                    ? { ArrowRight: 1, ArrowLeft: -1 }
                    : { ArrowLeft: 1, ArrowRight: -1 };
            let w = widths[side];
            if (e.key in grow) w += grow[e.key] * KEY_STEP * (e.shiftKey ? 4 : 1);
            else if (e.key === 'Home') w = COLUMN_LIMITS[side][0];
            else if (e.key === 'End') w = maxOf(side);
            else return;
            e.preventDefault();
            widths[side] = w;
            apply();
            save();
        });
        el.addEventListener('dblclick', () => {
            widths[side] = defaultWidths()[side];
            apply();
            save();
        });
    }
    window.addEventListener('resize', apply);
    window.addEventListener('localechange', apply);
    apply();
}

function initSections(root) {
    const saved = store.get(KEYS.sections) ?? {};
    for (const button of root.querySelectorAll('.grp-toggle[aria-controls]')) {
        const id = button.getAttribute('aria-controls');
        const body = document.getElementById(id);
        if (!body) continue;
        const show = open => {
            button.setAttribute('aria-expanded', String(open));
            body.hidden = !open;
            changed();
        };
        show(saved[id] !== false);
        button.addEventListener('click', () => {
            const open = button.getAttribute('aria-expanded') !== 'true';
            show(open);
            const state = store.get(KEYS.sections) ?? {};
            state[id] = open;
            store.set(KEYS.sections, state);
        });
    }
}

function initTabs(root) {
    const list = root.querySelector('.bottom-panel [role="tablist"]');
    if (!list) return null;
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const panel = id => document.getElementById(id);
    const toggle = document.getElementById('bottom-toggle');
    const panels = document.getElementById('bottom-panels');

    const setOpen = (open, { save = true } = {}) => {
        if (!toggle || !panels) return;
        toggle.setAttribute('aria-expanded', String(open));
        panels.hidden = !open;
        translateToggle(toggle);
        if (save) store.set(KEYS.bottom, !open);
        changed();
    };
    const translateToggle = b => {
        const open = b.getAttribute('aria-expanded') !== 'false';
        b.textContent = t(open ? 'lab.tabs.collapse' : 'lab.tabs.expand');
        b.setAttribute('aria-label', t(open ? 'lab.tabs.collapseName' : 'lab.tabs.expandName'));
    };
    const select = (tab, { focus = false, save = true } = {}) => {
        if (!tab) return;
        for (const other of tabs) {
            const on = other === tab;
            other.setAttribute('aria-selected', String(on));
            other.tabIndex = on ? 0 : -1;
            const p = panel(other.getAttribute('aria-controls'));
            if (p) p.hidden = !on;
        }
        if (panels?.hidden) setOpen(true);
        if (focus) tab.focus();
        if (save) store.set(KEYS.tab, tab.dataset.tab);
        changed();
    };

    list.addEventListener('click', e => select(e.target.closest('[role="tab"]')));
    list.addEventListener('keydown', e => {
        const i = tabs.indexOf(document.activeElement);
        if (i < 0) return;
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        select(tabs[(next + tabs.length) % tabs.length], { focus: true });
    });
    if (toggle) {
        bindI18n(toggle, translateToggle);
        toggle.addEventListener('click', () =>
            setOpen(toggle.getAttribute('aria-expanded') === 'false')
        );
    }

    const savedTab = store.get(KEYS.tab);
    select(tabs.find(tab => tab.dataset.tab === savedTab) ?? tabs[0], { save: false });
    setOpen(store.get(KEYS.bottom) !== true, { save: false });

    return { select: name => select(tabs.find(tab => tab.dataset.tab === name)) };
}
