/**
 * i18n.js — langue de l'interface (français, anglais).
 *
 * Langue : préférence enregistrée (localStorage, clé « visualseed:locale »), sinon
 * première langue connue du navigateur, sinon anglais. Le module se charge sous Node
 * (validateur, serveur, tests) : il ne touche aux API du navigateur qu'à l'usage,
 * et seulement si elles existent.
 *
 * Traductions : t('gallery.showcase'), t('card.seed', { seed }) ({{seed}} est remplacé).
 * Une entrée { one, other } est choisie selon params.count (règles de pluriel de la langue).
 * Une clé absente se replie sur l'anglais, puis sur la clé elle-même.
 *
 * Dans le HTML (appliqué par translateDOM, à l'ouverture et à chaque changement de langue) :
 *   data-i18n="clé"                  texte de l'élément
 *   data-i18n-attr="aria-label"      la traduction va dans cet attribut (ou plusieurs : "title,aria-label")
 *   data-i18n-params='{"count":3}'   paramètres de la traduction
 *   data-content-lang="fr"           texte d'auteur (générateur) : reçoit lang="fr" quand
 *                                    la page est dans une autre langue (RGAA 8.7)
 * Texte calculé (plusieurs clés, valeurs dépendant de la langue) : bindI18n(el, fn).
 * Chaque changement de langue émet l'événement window « localechange » ({ detail: { locale } }).
 */

import fr from './locales/fr.js';
import en from './locales/en.js';

export const DICTIONARIES = { fr, en };
export const LOCALES = Object.keys(DICTIONARIES);
export const DEFAULT_LOCALE = 'en';
export const LOCALE_KEY = 'visualseed:locale';

let current = null;

function storage() {
    try {
        return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
            ? localStorage
            : null;
    } catch {
        return null; // stockage interdit (navigation privée stricte, iframe sandbox…)
    }
}

/** Règle de choix, sans effet de bord : préférence connue, sinon langues du navigateur, sinon anglais. */
export function detectLocale({ saved = null, languages = [] } = {}) {
    if (LOCALES.includes(saved)) return saved;
    for (const tag of languages) {
        const base = String(tag ?? '')
            .toLowerCase()
            .split('-')[0];
        if (LOCALES.includes(base)) return base;
    }
    return DEFAULT_LOCALE;
}

/** Langue déduite de l'environnement (stockage, navigateur), sans la mémoriser. */
export function environmentLocale() {
    let saved = null;
    try {
        saved = storage()?.getItem(LOCALE_KEY) ?? null;
    } catch {
        saved = null;
    }
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const languages = nav.languages?.length ? nav.languages : [nav.language];
    return detectLocale({ saved, languages });
}

export function getLocale() {
    current ??= environmentLocale();
    return current;
}

/**
 * Change la langue : l'enregistre (sauf persist: false), met à jour <html lang> et les
 * textes marqués de la page, puis émet « localechange ». Langue inconnue : false.
 */
export function setLocale(locale, { persist = true } = {}) {
    if (!LOCALES.includes(locale)) return false;
    const changed = locale !== getLocale();
    current = locale;
    if (persist) {
        try {
            storage()?.setItem(LOCALE_KEY, locale);
        } catch {
            // préférence non enregistrée : la langue vaut pour cette page seulement
        }
    }
    if (typeof document !== 'undefined') {
        document.documentElement.lang = locale;
        translateDOM();
    }
    if (changed && typeof window !== 'undefined' && typeof CustomEvent === 'function')
        window.dispatchEvent(new CustomEvent('localechange', { detail: { locale } }));
    return true;
}

function lookup(locale, key) {
    let node = DICTIONARIES[locale];
    for (const part of String(key).split('.')) {
        if (node === null || typeof node !== 'object') return undefined;
        node = node[part];
    }
    return node;
}

const isPlural = entry =>
    entry !== null && typeof entry === 'object' && typeof entry.other === 'string';

function interpolate(text, params) {
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) =>
        params[name] !== undefined && params[name] !== null ? String(params[name]) : match
    );
}

/** Traduction dans une langue donnée (le validateur l'utilise pour répondre dans la langue demandée). */
export function translate(locale, key, params = {}, fallback = key) {
    let lang = LOCALES.includes(locale) ? locale : DEFAULT_LOCALE;
    let entry = lookup(lang, key);
    if (entry === undefined && lang !== DEFAULT_LOCALE) {
        lang = DEFAULT_LOCALE;
        entry = lookup(lang, key);
    }
    if (isPlural(entry)) {
        const category =
            typeof params.count === 'number'
                ? new Intl.PluralRules(lang).select(params.count)
                : 'other';
        entry = entry[category] ?? entry.other;
    }
    return typeof entry === 'string' ? interpolate(entry, params) : fallback;
}

/** Traduction dans la langue de l'interface. */
export function t(key, params = {}, fallback = key) {
    return translate(getLocale(), key, params, fallback);
}

// ---------------------------------------------------------------------------
// PAGE
// ---------------------------------------------------------------------------

const bound = new WeakMap();

function within(root, selector) {
    const found = [...root.querySelectorAll(selector)];
    if (root.matches?.(selector)) found.unshift(root);
    return found;
}

/** Applique la langue courante aux éléments marqués de `root` (la page entière par défaut). */
export function translateDOM(root = document) {
    for (const el of within(root, '[data-i18n]')) {
        let params = {};
        try {
            params = el.dataset.i18nParams ? JSON.parse(el.dataset.i18nParams) : {};
        } catch {
            params = {};
        }
        const text = t(el.dataset.i18n, params);
        if (el.dataset.i18nAttr)
            el.dataset.i18nAttr.split(',').forEach(a => el.setAttribute(a.trim(), text));
        else el.textContent = text;
    }
    for (const el of within(root, '[data-content-lang]')) applyContentLang(el);
    for (const el of within(root, '[data-i18n-bound]')) bound.get(el)?.(el);
}

function applyContentLang(el) {
    const lang = el.dataset.contentLang;
    if (lang && lang !== getLocale()) el.lang = lang;
    else el.removeAttribute('lang');
}

/** Marque un texte d'auteur écrit dans `lang` (sans effet si lang est vide). */
export function markContentLang(el, lang) {
    if (!lang) return el;
    el.dataset.contentLang = lang;
    applyContentLang(el);
    return el;
}

/** Texte calculé : `fn(el)` est appelé tout de suite, puis à chaque changement de langue. */
export function bindI18n(el, fn) {
    bound.set(el, fn);
    el.setAttribute('data-i18n-bound', '');
    fn(el);
    return el;
}

/** À l'ouverture d'une page : <html lang> et textes marqués. Retourne la langue. */
export function initI18n() {
    const locale = getLocale();
    if (typeof document !== 'undefined') {
        document.documentElement.lang = locale;
        translateDOM();
    }
    return locale;
}

/**
 * Sélecteur de langue : un bouton par langue (« FR », « EN »), dont le nom complet
 * (« FR – Français ») est dans sa propre langue ; aria-pressed indique la langue active.
 * La page doit définir la classe .sr-only (texte lu mais non affiché).
 */
export function createLocaleSwitch() {
    const group = document.createElement('div');
    group.className = 'locale-switch';
    group.setAttribute('role', 'group');
    group.dataset.i18n = 'locale.switchLabel';
    group.dataset.i18nAttr = 'aria-label';
    for (const code of LOCALES) {
        const button = document.createElement('button');
        button.type = 'button';
        button.lang = code;
        button.dataset.locale = code;
        const hidden = document.createElement('span');
        hidden.className = 'sr-only';
        hidden.textContent = ` – ${translate(code, 'locale.name')}`;
        button.append(code.toUpperCase(), hidden);
        button.addEventListener('click', () => setLocale(code));
        group.append(button);
    }
    bindI18n(group, g => {
        for (const b of g.querySelectorAll('button'))
            b.setAttribute('aria-pressed', String(b.dataset.locale === getLocale()));
    });
    translateDOM(group);
    return group;
}
