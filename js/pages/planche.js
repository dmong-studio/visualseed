/**
 * js/pages/planche.js — script de la page Planche de contrôle (tools/planche.html) : vitrine, anatomie et exploration d'un générateur ou du brouillon.
 * Sorti de la page le 20 novembre 2026 (axe A1, politique de sécurité du contenu :
 * script-src 'self', aucun script écrit dans une page). Les adresses de fetch() restent
 * relatives à la page, comme avant ; seuls les imports sont relatifs à ce fichier.
 */

import { VisualSeed } from '../VisualSeed.js';
import { validateGenerator } from '../generator.js';
import {
    renderCard,
    renderAnatomy,
    layoutAnatomy,
    renderExploration,
    authorText,
    DRAFT_KEY,
    readDraft,
} from '../generator-view.js';
import { initI18n, t, bindI18n } from '../i18n.js';

initI18n();
const params = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);

async function getGenerator(id) {
    // Brouillon : donnée non fiable (axe A3), refusé avec un message s'il le faut
    if (id === '__draft__') return readDraft();
    return (await fetch(`../generators/${id}.json`, { cache: 'no-store' })).json();
}

/** Brouillon refusé : la raison à la place des messages du validateur, planche vidée. */
function showRefusal(error) {
    const panel = Object.assign(document.createElement('div'), {
        className: 'issues bad',
        textContent: error.message,
    });
    panel.setAttribute('role', 'alert');
    $('issues').replaceChildren(panel);
    for (const box of ['showcase', 'anatomy', 'explore']) $(box).replaceChildren();
    document.body.dataset.ready = 'true';
}

async function show(id) {
    let gen;
    try {
        gen = await getGenerator(id);
    } catch (e) {
        if (!e.i18nKey) throw e;
        return showRefusal(e);
    }
    const title = $('title');
    title.removeAttribute('data-i18n');
    title.replaceChildren(authorText('span', gen, ['title']));
    $('desc').replaceChildren(authorText('span', gen, ['description']));

    // Messages du validateur, dans la langue de l'interface
    bindI18n($('issues'), box => {
        const issues = validateGenerator(gen);
        const panel = document.createElement('div');
        panel.className = issues.length ? 'issues bad' : 'issues';
        if (issues.length) {
            const head = document.createElement('b');
            head.textContent = t('planche.issues', { count: issues.length });
            const list = document.createElement('ul');
            for (const issue of issues)
                list.append(Object.assign(document.createElement('li'), { textContent: issue }));
            panel.append(head, list);
        } else panel.textContent = t('planche.valid');
        box.replaceChildren(panel);
    });

    const showcase = $('showcase');
    showcase.innerHTML = '';
    (gen.showcase ?? []).forEach((s, i) =>
        renderCard(showcase, gen, s.seed, s.axes ?? {}, { showcase: i, technical: true })
    );

    const perValue = Math.min(8, Math.max(1, parseInt($('per').value, 10) || 3));
    renderAnatomy($('anatomy'), gen, { seed: $('seed').value || 'anatomie', perValue });

    const count = Math.min(96, parseInt($('count').value, 10) || 32);
    renderExploration($('explore'), gen, { count, technical: true });
    document.body.dataset.ready = 'true';
}

await VisualSeed.initTextures();
const ids = await (await fetch('../generators/index.json', { cache: 'no-store' })).json();
const select = $('gen');
for (const id of ids) select.append(new Option(id, id));
if (localStorage.getItem(DRAFT_KEY)) {
    const option = new Option(t('planche.draftOption'), '__draft__');
    option.dataset.i18n = 'planche.draftOption';
    select.append(option);
}
select.value = params.has('draft') ? '__draft__' : (params.get('gen') ?? ids[0]);
if (params.get('seed')) $('seed').value = params.get('seed');
if (params.get('n')) $('count').value = params.get('n');
if (params.get('per')) $('per').value = params.get('per');
for (const el of ['gen', 'seed', 'per', 'count'])
    $(el).addEventListener('change', () => show(select.value));
window.addEventListener('resize', () => layoutAnatomy($('anatomy')));
await show(select.value);
