/**
 * js/pages/demo.js — script de la page Démonstration (demo.html) : pochettes, blog, série, image du jour, « Comment ça marche ».
 * Sorti de la page le 20 novembre 2026 (axe A1, politique de sécurité du contenu :
 * script-src 'self', aucun script écrit dans une page). Les adresses de fetch() restent
 * relatives à la page, comme avant ; seuls les imports sont relatifs à ce fichier.
 */

import { VisualSeed } from '../VisualSeed.js';
import {
    renderGenerator,
    renderGeneratorSVG,
    pickAxes,
    pickGenerator,
    generatorText,
} from '../generator.js';
import {
    listGenerators,
    describeImage,
    authorText,
    paletteName,
    exportFileName,
    showAuthorText,
} from '../generator-view.js';
import { initI18n, t, bindI18n, createLocaleSwitch, markContentLang } from '../i18n.js';
import * as D from '../demo.js';

initI18n();
document.getElementById('locale-switch').replaceWith(createLocaleSwitch());

const $ = id => document.getElementById(id);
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
const setParams = (node, params) => {
    node.dataset.i18nParams = JSON.stringify(params);
    node.textContent = t(node.dataset.i18n, params);
};

// Annonce aux lecteurs d'écran : vidée puis remplie, pour qu'un même message soit relu
const announcer = $('demo-announce');
const announce = message => {
    announcer.textContent = '';
    setTimeout(() => (announcer.textContent = message), 30);
};

const status = $('demo-status');
let gens;
try {
    await VisualSeed.initTextures();
    gens = await listGenerators();
} catch (e) {
    status.classList.add('error');
    delete status.dataset.i18n;
    status.textContent = t('demo.loadError', { message: e.message });
    throw e;
}
const byId = Object.fromEntries(gens.map(g => [g.id, g]));
const titleOf = gen => generatorText(gen, ['title']).text || gen.id;

// --- Une image : canvas avec son alternative, légende, bouton « Télécharger en SVG » ---
function drawFigure({ gen, seed, overrides = {}, size, caption = [], svgName = null }) {
    const fig = el('figure');
    const canvas = el('canvas');
    [canvas.width, canvas.height] = size;
    const axes = renderGenerator(canvas, gen, seed, overrides);
    canvas.setAttribute('role', 'img');
    canvas.dataset.gen = gen.id;
    canvas.dataset.seed = seed;
    bindI18n(canvas, c => c.setAttribute('aria-label', describeImage(gen, seed, axes)));
    fig.append(canvas);
    const cap = el('figcaption', {}, ...caption);
    if (svgName) cap.append(svgButton(gen, seed, overrides, size, svgName));
    if (cap.childNodes.length) fig.append(cap);
    return fig;
}

function svgButton(gen, seed, overrides, [width, height], name) {
    const btn = el('button', { type: 'button', className: 'btn small' });
    btn.append(
        tr('span', 'demo.downloadSvg'),
        bindI18n(el('span', { className: 'sr-only' }), s => {
            s.textContent = t('demo.svgOf', { name: typeof name === 'function' ? name() : name });
        })
    );
    btn.addEventListener('click', () => {
        const axes = pickAxes(gen, seed, overrides);
        const svg = renderGeneratorSVG(gen, seed, overrides, {
            width,
            height,
            title: describeImage(gen, seed, axes),
        });
        const file = exportFileName(gen, seed, width, height, 'svg');
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        const a = el('a', { href: url, download: file });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        announce(t('demo.svgDownloaded', { file }));
    });
    return btn;
}

// Erreur de saisie sous un champ (aria-invalid, aria-describedby)
function fieldError(input, errorEl, show) {
    errorEl.hidden = !show;
    const ids = new Set((input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean));
    if (show) {
        input.setAttribute('aria-invalid', 'true');
        ids.add(errorEl.id);
    } else {
        input.removeAttribute('aria-invalid');
        ids.delete(errorEl.id);
    }
    input.setAttribute('aria-describedby', [...ids].join(' '));
}

// --- Pochettes par défaut ---
setParams($('covers-lead'), { count: gens.length });
setParams($('galleries-link'), { count: gens.length });
const coversList = $('covers-list');
function coverItem(title, lang = null) {
    const gen = pickGenerator(gens, title);
    const name = markContentLang(el('b', { textContent: title }), lang);
    return el(
        'li',
        {},
        drawFigure({
            gen,
            seed: title,
            size: D.COVER_SIZE,
            svgName: title,
            caption: [name, authorText('span', gen, ['title'])],
        })
    );
}
for (const title of D.COVER_TITLES) coversList.append(coverItem(title, 'en'));
$('covers-code').textContent = D.coversSnippet();
const coverInput = $('cover-title');
const coverError = $('cover-title-error');
$('covers-form').addEventListener('submit', e => {
    e.preventDefault();
    const title = coverInput.value.trim();
    if (!title) {
        fieldError(coverInput, coverError, true);
        coverInput.focus();
        return;
    }
    fieldError(coverInput, coverError, false);
    coversList.prepend(coverItem(title));
    $('covers-code').textContent = D.coversSnippet(title);
    announce(t('demo.covers.added', { title, gallery: titleOf(pickGenerator(gens, title)) }));
    coverInput.value = '';
});
coverInput.addEventListener('input', () => {
    if (coverInput.value.trim()) fieldError(coverInput, coverError, false);
});

// --- Blog technique ---
const postsList = $('posts-list');
for (const post of D.BLOG_POSTS) {
    const gen = D.blogGenerator(gens, post.address, post.topic);
    const fig = drawFigure({
        gen,
        seed: post.address,
        size: D.BANNER_SIZE,
        svgName: () => t(`demo.blog.posts.${post.topic}`),
        caption: [el('code', { textContent: post.address }), authorText('span', gen, ['title'])],
    });
    postsList.append(
        el('li', {}, el('article', {}, tr('h3', `demo.blog.posts.${post.topic}`), fig))
    );
}
const topicSelect = $('blog-topic');
topicSelect.append(tr('option', 'demo.blog.topics.none', null, { value: '' }));
for (const topic of Object.keys(D.TOPICS))
    topicSelect.append(tr('option', `demo.blog.topics.${topic}`, null, { value: topic }));
topicSelect.value = D.BLOG_POSTS[0].topic;
const addressInput = $('blog-address');
function drawPreview() {
    const address = addressInput.value;
    const topic = topicSelect.value || null;
    const gen = D.blogGenerator(gens, address, topic);
    $('blog-preview').replaceChildren(
        drawFigure({
            gen,
            seed: address,
            size: D.BANNER_SIZE,
            svgName: address || '—',
            caption: [el('code', { textContent: address }), authorText('span', gen, ['title'])],
        })
    );
    $('blog-code').textContent = D.blogSnippet(address, topic);
}
let previewTimer = null;
addressInput.addEventListener('input', () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(drawPreview, 120);
});
topicSelect.addEventListener('change', drawPreview);
drawPreview();

// --- Série cohérente ---
const seriesGen = $('series-generator');
const seriesPalette = $('series-palette');
for (const id of Object.keys(D.SERIES)) {
    const option = el('option', { value: id });
    bindI18n(option, o => showAuthorText(o, generatorText(byId[id], ['title'])));
    seriesGen.append(option);
}
function fillPalettes() {
    const gen = byId[seriesGen.value];
    seriesPalette.replaceChildren(
        ...Object.keys(gen.axes.palette.values).map(id =>
            bindI18n(el('option', { value: id }), o => (o.textContent = paletteName(id)))
        )
    );
    seriesPalette.value = D.SERIES[gen.id].palette;
}
function drawSeries() {
    const gen = byId[seriesGen.value];
    const overrides = { palette: seriesPalette.value, ...D.SERIES[gen.id].overrides };
    const items = [];
    for (let n = 1; n <= D.EPISODES; n++) {
        const label = () => t('demo.series.episode', { n });
        items.push(
            el(
                'li',
                {},
                drawFigure({
                    gen,
                    seed: D.episodeSeed(n),
                    overrides,
                    size: D.SQUARE_SIZE,
                    svgName: label,
                    caption: [tr('b', 'demo.series.episode', { n })],
                })
            )
        );
    }
    $('episodes-list').replaceChildren(...items);
    $('series-code').textContent = D.seriesSnippet(gen.id, seriesPalette.value);
}
seriesGen.addEventListener('change', () => {
    fillPalettes();
    drawSeries();
});
seriesPalette.addEventListener('change', drawSeries);
fillPalettes();
drawSeries();

// --- Image du jour ---
const dayInput = $('day-date');
const dayError = $('day-date-error');
dayInput.value = D.daySeed();
function drawDay() {
    const seed = dayInput.value;
    if (!D.isDaySeed(seed)) {
        fieldError(dayInput, dayError, true);
        return;
    }
    fieldError(dayInput, dayError, false);
    const gen = pickGenerator(gens, seed);
    $('day-image').replaceChildren(
        drawFigure({
            gen,
            seed,
            size: [1200, 750],
            svgName: seed,
            caption: [el('b', { textContent: seed }), authorText('span', gen, ['title'])],
        })
    );
}
dayInput.addEventListener('change', drawDay);
drawDay();
$('day-code').textContent = D.daySnippet();

// --- Comment ça marche ---
const how = byId[D.HOW_GENERATOR];
$('how-palettes').replaceChildren(
    ...D.HOW_PALETTES.map(palette =>
        el(
            'li',
            {},
            drawFigure({
                gen: how,
                seed: D.HOW_SEED,
                overrides: { palette },
                size: D.STRIP_SIZE,
                caption: [bindI18n(el('span'), s => (s.textContent = paletteName(palette)))],
            })
        )
    )
);
const fixed = pickAxes(how, D.HOW_SEED, { palette: D.HOW_SEEDS_PALETTE });
$('how-seeds').replaceChildren(
    ...D.HOW_SEEDS.map(seed =>
        el(
            'li',
            {},
            drawFigure({
                gen: how,
                seed,
                overrides: fixed,
                size: D.STRIP_SIZE,
                caption: [el('code', { textContent: seed })],
            })
        )
    )
);
$('how-code').textContent = D.howSnippet();

status.textContent = '';
delete status.dataset.i18n;
document.body.dataset.ready = 'true';
