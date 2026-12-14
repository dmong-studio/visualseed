/**
 * js/pages/gallery.js — script de la page Galeries (index.html) : liste des galeries, galerie d'un générateur ou du brouillon (?draft), agrandissement et export.
 * Sorti de la page le 20 novembre 2026 (axe A1, politique de sécurité du contenu :
 * script-src 'self', aucun script écrit dans une page). Les adresses de fetch() restent
 * relatives à la page, comme avant ; seuls les imports sont relatifs à ce fichier.
 */

import {
    VisualSeed,
    loadGeneratorFromUrl,
    listGenerators,
    renderCard,
    renderAnatomy,
    layoutAnatomy,
    renderExploration,
    renderLarge,
    openInLab,
    axesLine,
    describeImage,
    authorText,
    imageSnippet,
    jsonFileName,
    CARD,
    EXPORT_FORMATS,
    MAX_EXPORT_SIZE,
    previewSize,
    parseSize,
    exportFileName,
} from '../generator-view.js';
import {
    axisSamples,
    validateGenerator,
    generatorText,
    translationProgress,
    usesTextures,
    renderGeneratorSVG,
} from '../generator.js';
import { initI18n, t, bindI18n, getLocale, createLocaleSwitch } from '../i18n.js';

initI18n();
document.getElementById('locale-switch').replaceWith(createLocaleSwitch());

const app = document.getElementById('app');
const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
};
// Texte d'interface : traduit tout de suite, puis à chaque changement de langue
const tr = (tag, key, params = null, props = {}) => {
    const node = el(tag, props);
    node.dataset.i18n = key;
    if (params) node.dataset.i18nParams = JSON.stringify(params);
    node.textContent = t(key, params ?? {});
    return node;
};

// --- Agrandissement : graine libre, format, export PNG ou SVG ---
const $ = id => document.getElementById(id);
const zoom = $('zoom');
const zoomCanvas = $('zoom-canvas');
const zoomStatus = $('zoom-status');
const snippetBox = $('zoom-snippet');
const snippetText = $('zoom-snippet-text');
const seedInput = $('zoom-seed');
const formatSelect = $('zoom-format');
const customBox = $('zoom-custom');
const sizeInputs = [$('zoom-width'), $('zoom-height')];
const sizeHelp = $('zoom-size-help');
const typeInputs = [...document.querySelectorAll('input[name="zoom-type"]')];
const texturesField = $('zoom-textures-field');
const texturesBox = $('zoom-textures');
const downloadButton = $('zoom-download');
// zoomState : générateur, image cliquée (origin), graine et axes affichés, taille exportée
let zoomState = null;
let statusTimer = null;
let redrawTimer = null;
let exporting = false;

for (const f of [...EXPORT_FORMATS, { id: 'custom' }])
    formatSelect.append(tr('option', `zoom.formats.${f.id}`, null, { value: f.id }));

// Message d'état annoncé (critère RGAA 7.5) : la zone est vidée puis remplie, pour
// qu'un même message soit annoncé à chaque fois ; `clearAfter` (ms) l'efface ensuite.
function announce(key, clearAfter = 0, params = null) {
    clearTimeout(statusTimer);
    zoomStatus.textContent = '';
    delete zoomStatus.dataset.i18n;
    delete zoomStatus.dataset.i18nParams;
    if (!key) return;
    statusTimer = setTimeout(() => {
        zoomStatus.dataset.i18n = key;
        if (params) zoomStatus.dataset.i18nParams = JSON.stringify(params);
        zoomStatus.textContent = t(key, params ?? {});
        if (clearAfter) statusTimer = setTimeout(() => announce(null), clearAfter);
    }, 100);
}

/** Taille exportée : celle du format choisi, ou celle saisie (null si une valeur est fausse). */
function chosenSize() {
    const format = EXPORT_FORMATS.find(f => f.id === formatSelect.value);
    if (format) return { width: format.width, height: format.height };
    const [w, h] = sizeInputs.map(input => parseSize(input.value));
    return w && h ? { width: w, height: h } : null;
}
const chosenType = () => typeInputs.find(input => input.checked).value;

/** Aide des dimensions saisies, ou message d'erreur relié au champ fautif (RGAA 11.10). */
function checkSizes() {
    let wrong = false;
    for (const input of sizeInputs) {
        const bad = !customBox.hidden && parseSize(input.value) === null;
        if (bad) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
        wrong ||= bad;
    }
    sizeHelp.classList.toggle('error', wrong);
    sizeHelp.dataset.i18n = wrong ? 'zoom.sizeInvalid' : 'zoom.sizeHelp';
    sizeHelp.dataset.i18nParams = JSON.stringify({ max: MAX_EXPORT_SIZE });
    sizeHelp.textContent = t(sizeHelp.dataset.i18n, { max: MAX_EXPORT_SIZE });
}

/** Le bouton de téléchargement nomme le type de fichier ; la case des textures suit le SVG. */
function showType() {
    const type = chosenType().toUpperCase();
    downloadButton.dataset.i18nParams = JSON.stringify({ type });
    downloadButton.textContent = t('zoom.download', { type });
    texturesField.hidden = !(chosenType() === 'svg' && usesTextures(zoomState.gen));
}

/**
 * Redessine l'aperçu : la graine saisie (les axes de l'image cliquée tant que la graine
 * est la sienne, sinon tirés de la graine) dans le format choisi, réduit pour l'écran.
 */
function redraw() {
    checkSizes();
    const size = chosenSize();
    if (!size) return;
    const { gen, origin } = zoomState;
    const seed = seedInput.value;
    const overrides = seed === origin.seed ? origin.overrides : {};
    [zoomCanvas.width, zoomCanvas.height] = previewSize(size.width, size.height);
    const axes = renderLarge(zoomCanvas, gen, seed, overrides);
    Object.assign(zoomState, { seed, overrides, axes, ...size });
    snippetBox.hidden = true;
    bindI18n(zoomCanvas, c =>
        c.setAttribute(
            'aria-label',
            t('zoom.alt', {
                image: describeImage(gen, seed, axes),
                width: size.width,
                height: size.height,
            })
        )
    );
    bindI18n($('zoom-info'), info =>
        info.replaceChildren(
            el('b', { textContent: t('card.seed', { seed }) }),
            ...(Object.keys(axes).length ? [' · ', axesLine(gen, axes)] : []),
            ` · ${t('zoom.size', size)}`
        )
    );
}
const redrawSoon = () => {
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(redraw, 200);
};

function openZoom(gen, { seed, overrides }, draft = false) {
    zoomState = { gen, draft, origin: { seed, overrides } };
    seedInput.value = seed;
    showType();
    redraw();
    announce(null);
    zoom.showModal();
}

seedInput.addEventListener('input', redrawSoon);
for (const input of sizeInputs) input.addEventListener('input', redrawSoon);
formatSelect.addEventListener('change', () => {
    if (formatSelect.value === 'custom' && customBox.hidden) {
        // Sur mesure : les champs partent de la taille affichée
        sizeInputs[0].value = zoomState.width;
        sizeInputs[1].value = zoomState.height;
    }
    customBox.hidden = formatSelect.value !== 'custom';
    redraw();
});
for (const input of typeInputs) input.addEventListener('change', showType);

// Code qui reproduit l'image affichée, à la taille exportée (commentaires dans la langue de l'interface)
const zoomSnippet = () =>
    imageSnippet(zoomState.gen, zoomState.seed, zoomState.overrides, {
        width: zoomState.width,
        height: zoomState.height,
        draft: zoomState.draft,
    });
$('zoom-close').onclick = () => zoom.close();
zoom.addEventListener('click', e => {
    if (e.target === zoom) zoom.close();
});

/**
 * Export à la taille choisie, dessiné hors écran : un <canvas> de la page (non affiché),
 * pour qu'un export à la taille de l'aperçu ait les mêmes pixels ; ou le SVG.
 * « Préparation… » puis le nom du fichier sont annoncés par #zoom-status.
 */
downloadButton.onclick = async () => {
    if (exporting) return;
    clearTimeout(redrawTimer);
    redraw();
    const size = chosenSize();
    if (!size) {
        sizeInputs.find(input => input.getAttribute('aria-invalid'))?.focus();
        return;
    }
    const { gen, seed, overrides, axes } = zoomState;
    const type = chosenType();
    const file = exportFileName(gen, seed, size.width, size.height, type);
    exporting = true;
    downloadButton.setAttribute('aria-disabled', 'true');
    announce('zoom.preparing');
    // Le message s'affiche avant le calcul, qui occupe la page (1,7 s pour une A4 d'Origami)
    await new Promise(resolve => setTimeout(resolve, 150));
    try {
        let blob;
        if (type === 'svg') {
            const svg = renderGeneratorSVG(gen, seed, overrides, {
                ...size,
                title: describeImage(gen, seed, axes),
                textures: texturesField.hidden || texturesBox.checked,
            });
            blob = new Blob([svg], { type: 'image/svg+xml' });
        } else {
            const canvas = Object.assign(document.createElement('canvas'), size);
            renderLarge(canvas, gen, seed, overrides);
            blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('toBlob');
        }
        const href = URL.createObjectURL(blob);
        el('a', { download: file, href }).click();
        setTimeout(() => URL.revokeObjectURL(href), 60000);
        announce('zoom.downloaded', 8000, { file });
    } catch {
        announce('zoom.exportFailed');
    } finally {
        exporting = false;
        downloadButton.removeAttribute('aria-disabled');
    }
};
document.getElementById('zoom-code').onclick = async () => {
    try {
        // Absent hors HTTPS (sauf localhost) : l'erreur mène au même repli qu'un refus
        await navigator.clipboard.writeText(zoomSnippet());
        announce('zoom.copied', 5000);
    } catch {
        // Presse-papiers refusé : l'extrait s'affiche sous la barre, sélectionné
        bindI18n(snippetText, area => (area.value = zoomSnippet()));
        snippetBox.hidden = false;
        snippetText.focus();
        snippetText.select();
        announce('zoom.copyRefused');
    }
};
document.getElementById('zoom-lab').onclick = () =>
    openInLab(zoomState.gen, zoomState.seed, zoomState.overrides);

// --- Liste des générateurs ---
async function showList() {
    const gens = await listGenerators();
    app.append(
        el(
            'header',
            { className: 'hero' },
            tr('h1', 'gallery.listTitle'),
            tr('p', 'gallery.listLead')
        )
    );
    const list = el('ul', { className: 'list' });
    app.append(list);
    for (const gen of gens) {
        const link = el('a', { href: `index.html?gen=${encodeURIComponent(gen.id)}` });
        list.append(el('li', {}, link));
        const cover = gen.showcase?.[0] ?? { seed: gen.id };
        // L'image est décorative : le lien est nommé par le titre et la description
        const fig = renderCard(link, gen, cover.seed, cover.axes ?? {}, {
            size: [600, 375],
            decorative: true,
        });
        const axesCount = Object.keys(gen.axes ?? {}).length;
        // Mention « FR » : la galerie n'est pas entièrement traduite dans la langue de l'interface
        const complete = new Map();
        const isComplete = locale => {
            if (!complete.has(locale)) {
                const { done, total } = translationProgress(gen, locale);
                complete.set(locale, done === total);
            }
            return complete.get(locale);
        };
        const code = el('span', { textContent: (gen.lang ?? '').toUpperCase() });
        code.setAttribute('aria-hidden', 'true');
        const spoken = el('span', { className: 'sr-only' });
        const badge = bindI18n(el('span', { className: 'lang-badge' }, code, spoken), b => {
            b.hidden = !gen.lang || isComplete(getLocale());
            spoken.textContent = ` ${t('lang.contentIn', { language: t(`lang.names.${gen.lang}`) })}`;
        });
        fig.querySelector('figcaption').replaceChildren(
            el('h2', {}, authorText('span', gen, ['title']), badge),
            authorText('span', gen, ['description']),
            ' — ',
            tr('span', 'gallery.axesCount', { count: axesCount })
        );
    }
}

// --- Galerie d'un générateur ---
async function showGallery(gen, draft) {
    // La page n'est plus la liste : le lien « Galeries » de l'en-tête n'est plus la page en cours
    document.getElementById('nav-galleries')?.removeAttribute('aria-current');
    // Titre de la page : celui du générateur, traduit s'il l'a été
    const pageTitle = document.querySelector('title');
    pageTitle.removeAttribute('data-i18n');
    bindI18n(
        pageTitle,
        () => (document.title = `${generatorText(gen, ['title']).text} — VisualSeed`)
    );
    const open = info => openZoom(gen, info, draft);

    const title = el('h1', {}, authorText('span', gen, ['title']));
    if (draft) title.append(tr('span', 'gallery.draft', null, { className: 'draft-badge' }));
    const chips = el(
        'ul',
        { className: 'chips' },
        ...Object.entries(gen.axes ?? {}).map(([name, axis]) =>
            el(
                'li',
                { className: 'chip' },
                authorText('b', gen, ['axes', name, 'label']),
                document.createTextNode(` · ${axisSamples(axis).length}`)
            )
        )
    );
    const editHref = draft
        ? 'lab.html?draft=1'
        : `lab.html?generator=${encodeURIComponent(gen.id)}`;
    const download = tr('button', 'gallery.downloadJson', null, { className: 'btn' });
    download.onclick = () => {
        const blob = new Blob([JSON.stringify(gen, null, 2)], { type: 'application/json' });
        const a = el('a', { download: jsonFileName(gen), href: URL.createObjectURL(blob) });
        a.click();
        URL.revokeObjectURL(a.href);
    };
    app.append(
        el(
            'header',
            { className: 'hero' },
            title,
            authorText('p', gen, ['description']),
            chips,
            el(
                'div',
                { className: 'actions' },
                tr('a', 'gallery.editInLab', null, { className: 'btn primary', href: editHref }),
                download
            )
        )
    );

    // Messages du validateur, dans la langue de l'interface
    if (validateGenerator(gen).length) {
        app.append(
            bindI18n(el('div', { className: 'message' }), message => {
                const issues = validateGenerator(gen);
                message.replaceChildren(
                    el('b', { textContent: t('gallery.issues', { count: issues.length }) }),
                    document.createTextNode(issues.join(' · '))
                );
            })
        );
    }

    if (gen.showcase?.length) {
        const showcase = el('ul', { className: 'showcase' });
        app.append(el('section', {}, tr('h2', 'gallery.showcase'), showcase));
        gen.showcase.forEach((s, i) =>
            renderCard(showcase, gen, s.seed, s.axes ?? {}, {
                showcase: i,
                short: true,
                size: i === 0 ? [1200, 560] : CARD,
                onClick: open,
            })
        );
    }

    const anatomy = el('div');
    app.append(
        el(
            'section',
            {},
            tr('h2', 'gallery.anatomy'),
            tr('p', 'gallery.anatomyLead', null, { className: 'lead' }),
            anatomy
        )
    );
    renderAnatomy(anatomy, gen, { perValue: 3, onClick: open });
    window.addEventListener('resize', () => layoutAnatomy(anatomy));

    const explore = el('ul', { className: 'explore' });
    let offset = 0;
    const more = tr('button', 'gallery.newSeeds', null, { className: 'btn' });
    // Le remplacement des images est annoncé (bonne pratique du critère RGAA 7.5)
    const announced = el('p', { className: 'sr-only', id: 'explore-status' });
    announced.setAttribute('aria-live', 'polite');
    more.onclick = () => {
        offset += 32;
        renderExploration(explore, gen, { count: 32, offset, onClick: open });
        announced.textContent = '';
        setTimeout(() => (announced.textContent = t('gallery.newSeedsDone', { count: 32 })), 100);
    };
    app.append(
        el(
            'section',
            {},
            tr('h2', 'gallery.exploration'),
            tr('p', 'gallery.explorationLead', null, { className: 'lead' }),
            explore,
            el('div', { className: 'actions' }, more),
            announced
        )
    );
    renderExploration(explore, gen, { count: 32, onClick: open });
}

try {
    await VisualSeed.initTextures();
    const { gen, draft } = await loadGeneratorFromUrl();
    if (gen) await showGallery(gen, draft);
    else await showList();
} catch (e) {
    app.append(
        e.i18nKey
            ? tr('div', e.i18nKey, e.i18nParams, { className: 'message' })
            : el('div', { className: 'message', textContent: e.message })
    );
}
document.body.dataset.ready = 'true';
