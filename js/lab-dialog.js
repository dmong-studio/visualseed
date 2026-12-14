/**
 * lab-dialog.js — Fenêtres modales et annonces du Labo.
 *
 * Remplace les fenêtres du système (alert, confirm) par une fenêtre dans la page :
 * <dialog id="lab-dialog"> ouvert par showModal() (focus enfermé, Échap), nommé par son titre
 * (aria-labelledby), décrit par son texte (aria-describedby). Le focus va sur le bouton désigné
 * à l'ouverture (`focus`, sinon le premier), puis revient au bouton qui l'a ouverte.
 *
 * Les textes passent par textContent : un texte d'auteur peut porter sa langue
 * ({ text, lang }) sans risque d'être lu comme du HTML.
 *
 * announce() : message d'état annoncé par la zone #lab-announce (critère 7.5 du RGAA), vidée
 * puis remplie pour qu'un même message soit annoncé deux fois.
 */

let pending = null; // { resolve } de la fenêtre ouverte
let announceTimer = null;
let announceQueue = [];

/** Élément ; les enfants sont des nœuds, des textes, ou des textes d'auteur { text, lang }. */
export function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else el.setAttribute(k, v === true ? '' : v);
    }
    for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        el.append(textNode(child));
    }
    return el;
}

/** Texte, nœud, ou texte d'auteur { text, lang } (marqué de sa langue). */
function textNode(child) {
    if (child instanceof Node) return child;
    if (typeof child === 'object' && 'text' in child) {
        return child.lang ? h('span', { lang: child.lang }, String(child.text)) : child.text;
    }
    return String(child);
}

/**
 * Texte traduit dont les {{paramètres}} sont des textes ou des textes d'auteur { text, lang } :
 * liste de nœuds à placer dans un élément (titre, paragraphe).
 */
export function fill(template, params = {}) {
    return template
        .split(/\{\{(\w+)\}\}/)
        .map((part, i) => (i % 2 ? textNode(params[part] ?? '') : part));
}

/**
 * Ouvre la fenêtre et attend le choix : la valeur du bouton choisi, ou null (Échap, ou une
 * autre fenêtre ouverte à la place).
 *
 * @param {object} o
 * @param {string|Node} o.title
 * @param {Array<Node|string>} o.content  contenu (texte d'aide, liste…), qui décrit la fenêtre
 * @param {Array<{label, value, primary?, focus?, href?}>} o.actions  boutons, ou un lien (href)
 * @param {Element} [o.opener]  reçoit le focus à la fermeture (s'il est encore dans la page)
 * @param {string} [o.className]  classe en plus (largeur, mise en forme)
 */
export function showDialog({ title, content = [], actions, opener = null, className = '' }) {
    const dialog = document.getElementById('lab-dialog');
    if (!dialog) return Promise.resolve(null);
    pending?.resolve(null);

    const buttons = actions.map(a =>
        a.href
            ? h(
                  'a',
                  {
                      class: a.primary ? 'btn-main' : 'btn-secondary',
                      href: a.href,
                      target: '_blank',
                      rel: 'noopener',
                      'data-dialog-value': a.value,
                  },
                  a.label
              )
            : h(
                  'button',
                  {
                      type: 'button',
                      class: a.primary ? 'btn-main' : 'btn-secondary',
                      'data-dialog-value': a.value,
                  },
                  a.label
              )
    );
    dialog.className = `gen-dialog lab-dialog ${className}`.trim();
    dialog.replaceChildren(
        h('div', { class: 'gen-dialog-head' }, h('h2', { id: 'lab-dialog-title' }, title)),
        h('div', { id: 'lab-dialog-body', class: 'lab-dialog-body' }, content),
        h('div', { class: 'gen-dialog-actions lab-dialog-actions' }, buttons)
    );

    return new Promise(resolve => {
        const finish = value => {
            if (pending !== entry) return;
            pending = null;
            dialog.removeEventListener('click', onClick);
            dialog.removeEventListener('cancel', onCancel);
            if (dialog.open) dialog.close();
            if (opener?.isConnected) opener.focus();
            resolve(value);
        };
        const onClick = e => {
            const target = e.target.closest('[data-dialog-value]');
            if (!target) return;
            // Un lien s'ouvre dans un nouvel onglet ; la fenêtre se ferme
            finish(target.dataset.dialogValue);
        };
        // Échap : l'événement cancel arrive tout de suite (close attend le rendu suivant)
        const onCancel = e => {
            e.preventDefault();
            finish(null);
        };
        const entry = { resolve: finish };
        pending = entry;
        dialog.addEventListener('click', onClick);
        dialog.addEventListener('cancel', onCancel);
        dialog.showModal();
        const index = Math.max(
            0,
            actions.findIndex(a => a.focus)
        );
        buttons[index]?.focus();
    });
}

/**
 * Erreur de saisie sous un champ (RGAA 11.10) : texte dans `box`, champ marqué aria-invalid et
 * décrit par le message ; texte vide = erreur effacée. `text` peut être une liste de nœuds
 * (fill), pour qu'une partie du message porte sa propre langue.
 */
export function setFieldError(input, box, text) {
    if (!input || !box) return;
    const ids = (input.getAttribute('aria-describedby') ?? '')
        .split(/\s+/)
        .filter(id => id && id !== box.id);
    if (text?.length) {
        if (Array.isArray(text)) box.replaceChildren(...text);
        else box.textContent = text;
        box.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        ids.push(box.id);
    } else {
        box.textContent = '';
        box.hidden = true;
        input.removeAttribute('aria-invalid');
    }
    if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
    else input.removeAttribute('aria-describedby');
}

/**
 * Message d'état annoncé aux lecteurs d'écran (zone masquée #lab-announce). Les messages
 * d'une même action (axe supprimé, puis validation qui change) sont mis bout à bout.
 */
export function announce(text) {
    const zone = document.getElementById('lab-announce');
    if (!zone || !text) return;
    if (announceTimer === null) {
        zone.textContent = '';
        announceQueue = [];
    }
    clearTimeout(announceTimer);
    if (!announceQueue.includes(text)) announceQueue.push(text);
    announceTimer = setTimeout(() => {
        announceTimer = null;
        zone.textContent = announceQueue.join(' ');
    }, 100);
}
