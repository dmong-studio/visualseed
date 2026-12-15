/**
 * generator-view.js — briques d'affichage communes à la galerie et à la planche de contrôle.
 *
 * Langues : les textes d'interface suivent la langue choisie (i18n.js). Un texte d'un
 * générateur s'affiche dans la langue de l'interface si l'auteur l'a traduit (blocs i18n,
 * generatorText), sinon dans sa langue d'origine (champ `lang`) ; il porte alors ce `lang`
 * quand il diffère de celui de la page. Les valeurs d'un axe de palette (isPaletteAxis)
 * s'affichent avec le nom traduit des palettes.
 */

import { VisualSeed } from './VisualSeed.js';
import {
    renderGenerator,
    resolveGenerator,
    axisSamples,
    isPaletteAxis,
    generatorText,
    usesTextures,
    readUntrustedJson,
    generatorIntakeIssues,
} from './generator.js';
import { t, translate, getLocale, bindI18n, markContentLang } from './i18n.js';

// Échanges entre pages via le stockage du navigateur (même origine)
export const DRAFT_KEY = 'visualseed:draft-generator';
export const LAB_IMPORT_KEY = 'visualseed:lab-import';

export const THUMB = [360, 225];
export const CARD = [480, 300];

const storage = {
    get(key) {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, value);
            return true;
        } catch {
            return false;
        }
    },
};

/** Erreur dont le message est traduit ; la page peut le retraduire si la langue change. */
function localizedError(key, params = {}) {
    return Object.assign(new Error(t(key, params)), { i18nKey: key, i18nParams: params });
}

/**
 * Charge le générateur désigné par l'URL : ?gen=<id> (publié) ou ?draft (brouillon du Labo).
 * @param base chemin relatif vers la racine du site ('' ou '../')
 */
export async function loadGeneratorFromUrl(base = '') {
    const params = new URLSearchParams(location.search);
    if (params.has('draft')) {
        const gen = readDraft();
        if (!gen) throw localizedError('gallery.noDraft');
        return { gen, draft: true };
    }
    const id = params.get('gen');
    if (!id) return { gen: null, draft: false };
    const res = await fetch(`${base}generators/${encodeURIComponent(id)}.json`, {
        cache: 'no-store',
    });
    if (!res.ok) throw localizedError('gallery.notFound', { id });
    return { gen: await res.json(), draft: false };
}

export async function listGenerators(base = '') {
    const ids = await (await fetch(`${base}generators/index.json`, { cache: 'no-store' })).json();
    return Promise.all(
        ids.map(async id =>
            (await fetch(`${base}generators/${id}.json`, { cache: 'no-store' })).json()
        )
    );
}

/**
 * Brouillon du Labo, lu comme une donnée non fiable (axe A3) : toute page de la même origine
 * peut l'écrire. Refusé (erreur traduite, `gallery.draftRefused`) s'il dépasse 2 Mo, s'il est
 * illisible, mal formé ou au-delà des plafonds de coût ; il reste alors dans le stockage.
 * @returns {object|null} le générateur, null s'il n'y a pas de brouillon
 */
export function readDraft() {
    const raw = storage.get(DRAFT_KEY);
    if (!raw) return null;
    const read = readUntrustedJson(raw);
    const reason = read.error ?? generatorIntakeIssues(read.value).slice(0, 3).join(' ; ');
    if (reason) throw localizedError('gallery.draftRefused', { reason });
    return read.value;
}

export function saveDraft(gen) {
    return storage.set(DRAFT_KEY, JSON.stringify(gen));
}

/** Ouvre une image précise dans le Labo (document résolu + graine). */
export function openInLab(gen, seed, overrides = {}, base = '') {
    const { doc } = resolveGenerator(gen, seed, overrides);
    storage.set(LAB_IMPORT_KEY, JSON.stringify({ seed, ...doc }));
    window.open(`${base}lab.html?import=1`, '_blank');
}

/** Nom du fichier JSON d'un générateur téléchargé depuis la galerie (identifiant nettoyé). */
export function jsonFileName(gen) {
    return `${seedSlug(gen.id) || 'generateur'}.json`;
}

// ---------------------------------------------------------------------------
// CODE D'UNE IMAGE (« Copier le code » de l'agrandissement)
// ---------------------------------------------------------------------------

/** Dépôt public servi par jsDelivr, cité dans l'extrait (adresse à vérifier après publication). */
export const CDN_BASE = 'https://cdn.jsdelivr.net/gh/dmong-studio/visualseed@1.0.0/';

/**
 * Texte JSON ou littéral JavaScript rendu sûr dans un <script> et dans un commentaire // :
 * « < » devient \x3C (ni </script> ni <!-- ne peuvent apparaître), et les séparateurs de
 * ligne et de paragraphe Unicode (U+2028, U+2029), qui terminent une ligne de JavaScript,
 * sont écrits en séquences d'échappement. Ces caractères n'apparaissent qu'à l'intérieur
 * des chaînes : les séquences y sont valides.
 */
const scriptSafe = text =>
    text
        .replace(/</g, '\\x3C')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');

/** Littéral de chaîne JavaScript entre apostrophes, sans danger dans un <script>. */
export function jsString(value) {
    const escaped = JSON.stringify(String(value))
        .slice(1, -1)
        .replace(/\\"/g, '"')
        .replace(/'/g, "\\'");
    return `'${scriptSafe(escaped)}'`;
}

/**
 * Valeur JavaScript quelconque, sans danger dans un <script> : chaîne par jsString, autre
 * valeur (nombre, booléen, objet, tableau, null) en JSON échappé par scriptSafe.
 */
export function jsValue(value) {
    if (typeof value === 'string') return jsString(value);
    return scriptSafe(JSON.stringify(value) ?? 'undefined');
}

/** Objet JavaScript sur une ligne : { palette: 'jaune', inclinaison: 45 }. */
function jsObject(obj) {
    const entries = Object.entries(obj).map(
        ([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : jsString(k)}: ${jsValue(v)}`
    );
    return `{ ${entries.join(', ')} }`;
}

/**
 * Extrait HTML qui reproduit une image : un canvas aux dimensions de l'image, les imports,
 * le chargement du JSON du générateur, resolveGenerator avec les axes imposés, puis render ;
 * avant cela initTextures si le générateur a des textures. Les chemins visent une copie du
 * dépôt (dossier visualseed/ à côté de la page) ; un commentaire donne l'adresse jsDelivr.
 * Les commentaires sont dans la langue `locale` (par défaut celle de l'interface).
 * draft : brouillon du Labo, chargé depuis le JSON téléchargé et non depuis generators/.
 */
export function imageSnippet(
    gen,
    seed,
    overrides = {},
    { width = 1200, height = 750, draft = false, locale = getLocale() } = {}
) {
    const tr = (key, params) => translate(locale, `zoom.snippet.${key}`, params);
    const lib = './visualseed/';
    const json = draft
        ? `./${jsonFileName(gen)}`
        : `${lib}generators/${encodeURIComponent(gen.id)}.json`;
    const draftNote = draft
        ? ` // ${tr('draft', { button: translate(locale, 'gallery.downloadJson') })}`
        : '';
    const imposed = Object.keys(overrides).length ? `, ${jsObject(overrides)}` : '';
    return [
        `<canvas id="visualseed" width="${width}" height="${height}"></canvas>`,
        '<script type="module">',
        `  // ${tr('paths')}`,
        `  // ${tr('cdn', { url: CDN_BASE })}`,
        `  import { VisualSeed } from '${lib}js/VisualSeed.js';`,
        `  import { resolveGenerator } from '${lib}js/generator.js';`,
        '',
        ...(usesTextures(gen) ? [`  await VisualSeed.initTextures(); // ${tr('textures')}`] : []),
        `  const gen = await (await fetch(${jsString(json)})).json();${draftNote}`,
        `  const seed = ${jsString(seed)};`,
        `  const { doc } = resolveGenerator(gen, seed${imposed});`,
        `  VisualSeed.render(document.getElementById('visualseed'), seed, doc);`,
        '</script>',
        '',
    ].join('\n');
}

/** Résumé technique « axe=valeur » (identifiants, tels qu'écrits dans le JSON). */
export function axesSummary(axes) {
    return Object.entries(axes)
        .map(([k, v]) => `${k}=${v}`)
        .join(' · ');
}

// ---------------------------------------------------------------------------
// NOMS AFFICHÉS
// ---------------------------------------------------------------------------

/** Nom d'une palette du moteur dans la langue de l'interface (à défaut, son identifiant). */
export function paletteName(id) {
    return t(`palettes.${id}`, {}, String(id));
}

const paletteAxesCache = new WeakMap();

/** Noms des axes de palette d'un générateur (calculés une fois par générateur). */
export function paletteAxes(gen) {
    if (!paletteAxesCache.has(gen))
        paletteAxesCache.set(
            gen,
            new Set(Object.keys(gen.axes ?? {}).filter(name => isPaletteAxis(gen, name)))
        );
    return paletteAxesCache.get(gen);
}

/**
 * Valeur d'axe à afficher : { text, lang }. Axe de palette → nom traduit (langue de
 * l'interface, lang null) ; sinon le nom donné par l'auteur (generatorText) : sa traduction
 * dans la langue de l'interface, ou la valeur telle qu'écrite, dans la langue du générateur.
 */
export function axisValueText(gen, name, value) {
    if (paletteAxes(gen).has(name)) return { text: paletteName(value), lang: null };
    return generatorText(gen, ['axes', name, 'values', value]);
}

/** Nom d'axe à afficher : { text, lang } (le nom de l'auteur, sinon l'identifiant). */
function axisLabelText(gen, name) {
    const label = generatorText(gen, ['axes', name, 'label']);
    return label.text ? label : { text: name, lang: null };
}

/** Valeurs d'axes lisibles, en texte seul : « Palette : Aube », un élément par axe. */
function axisValueParts(gen, axes) {
    return Object.entries(axes).map(([name, value]) =>
        t('card.axisValue', {
            label: axisLabelText(gen, name).text,
            value: axisValueText(gen, name, value).text,
        })
    );
}

/** Valeurs d'axes lisibles en une ligne de texte (info-bulle) : « Palette : Aube · Disposition : spirale ». */
export function axesText(gen, axes) {
    return axisValueParts(gen, axes).join(' · ');
}

/**
 * Valeurs d'axes lisibles, dans un <span> qui suit la langue de l'interface : noms d'axes et
 * valeurs de l'auteur (traduits s'il les a traduits), chacun marqué de sa langue (RGAA 8.7) ;
 * noms des palettes du moteur traduits. Les identifiants du JSON restent dans axesSummary.
 */
export function axesLine(gen, axes) {
    return bindI18n(document.createElement('span'), line => {
        const parts = [];
        for (const [name, value] of Object.entries(axes)) {
            if (parts.length) parts.push(' · ');
            parts.push(
                showAuthorText(document.createElement('span'), axisLabelText(gen, name)),
                t('card.labelSep'),
                showAuthorText(document.createElement('span'), axisValueText(gen, name, value))
            );
        }
        line.className = 'axes-line';
        line.replaceChildren(...parts);
    });
}

/** Alternative d'une image : titre, graine et valeur de chaque axe. */
export function describeImage(gen, seed, axes) {
    const parts = axisValueParts(gen, axes);
    const title = generatorText(gen, ['title']).text || (gen.id ?? '');
    const params = { title, seed, axes: parts.join(', ') };
    return parts.length ? t('card.alt', params) : t('card.altNoAxes', params);
}

/**
 * Nom court d'une vignette cliquable, après « Agrandir : » : ce que la vignette montre déjà à
 * l'écran (« Disposition : spirale » dans l'anatomie, la légende dans la vitrine), sinon
 * titre et graine. Les valeurs d'axes n'y sont pas : décision de l'auteur du 15 décembre,
 * après un passage avec NVDA (trop longues à écouter à chaque image). Elles restent lisibles
 * sous les images de l'exploration et dans l'agrandissement.
 */
function cardOpenName(gen, seed, axes, { captionAxis, showcase }) {
    if (captionAxis !== undefined)
        return t('card.axisValue', {
            label: axisLabelText(gen, captionAxis).text,
            value: axisValueText(gen, captionAxis, axes[captionAxis]).text,
        });
    if (showcase !== undefined) {
        const caption = generatorText(gen, ['showcase', showcase, 'caption']).text;
        if (caption) return caption;
    }
    const title = generatorText(gen, ['title']).text || (gen.id ?? '');
    return t('card.altNoAxes', { title, seed });
}

/** Pose un texte d'auteur { text, lang } dans un élément, marqué de sa langue (RGAA 8.7). */
export function showAuthorText(node, { text, lang }, fallback = '') {
    node.textContent = text || fallback;
    if (lang) markContentLang(node, lang);
    else {
        delete node.dataset.contentLang;
        node.removeAttribute('lang');
    }
    return node;
}

/**
 * Élément contenant un texte d'auteur, désigné par son chemin (voir generatorText) : sa
 * traduction dans la langue de l'interface, sinon l'original. Il suit les changements de langue.
 */
export function authorText(tag, gen, path, fallback = '') {
    return bindI18n(document.createElement(tag), node =>
        showAuthorText(node, generatorText(gen, path), fallback)
    );
}

// ---------------------------------------------------------------------------
// VIGNETTES
// ---------------------------------------------------------------------------

/**
 * Vignette : <figure> avec un canvas rendu.
 * options :
 *   showcase     indice dans gen.showcase : la légende est celle de cette image de la vitrine
 *   captionAxis  nom d'axe : la légende est la valeur de cet axe (anatomie)
 *   short        légende réduite à la légende (sinon suivie des valeurs d'axes)
 *   technical    valeurs d'axes en identifiants du JSON (« palette=aube », planche de contrôle) ;
 *                sinon noms lisibles dans la langue de l'interface (« Palette : Aube »)
 *   size [w, h], onClick(info)
 *   decorative   l'image est ignorée des lecteurs d'écran (un texte voisin la nomme déjà) ;
 *                sinon role="img" et une alternative : titre, graine, valeurs d'axes
 * Avec onClick, l'image est dans un bouton au nom court (voir cardOpenName), et le bouton
 * remplace l'image pour les lecteurs d'écran.
 */
export function renderCard(
    container,
    gen,
    seed,
    overrides = {},
    {
        showcase,
        captionAxis,
        short = false,
        technical = false,
        size = CARD,
        onClick,
        decorative = false,
    } = {}
) {
    const fig = document.createElement('figure');
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = size;
    const axes = renderGenerator(canvas, gen, seed, overrides);
    bindI18n(fig, f => {
        const summary = technical ? axesSummary(axes) : axesText(gen, axes);
        f.title = t('card.tooltip', { seed, axes: summary });
    });
    if (decorative || onClick) canvas.setAttribute('aria-hidden', 'true');
    else {
        canvas.setAttribute('role', 'img');
        bindI18n(canvas, c => c.setAttribute('aria-label', describeImage(gen, seed, axes)));
    }
    if (onClick) {
        // Image cliquable : un vrai bouton (Entrée et Espace, annoncé comme tel ; RGAA 7.1),
        // nommé « Agrandir : » suivi d'un nom court (cardOpenName)
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'zoom-btn';
        bindI18n(button, b =>
            b.setAttribute(
                'aria-label',
                t('card.open', {
                    image: cardOpenName(gen, seed, axes, { captionAxis, showcase }),
                })
            )
        );
        button.append(canvas);
        fig.append(button);
    } else fig.append(canvas);

    const cap = document.createElement('figcaption');
    const strong = document.createElement('b');
    if (captionAxis !== undefined) {
        bindI18n(strong, b =>
            showAuthorText(b, axisValueText(gen, captionAxis, axes[captionAxis]))
        );
    } else if (showcase !== undefined) {
        bindI18n(strong, b =>
            showAuthorText(b, generatorText(gen, ['showcase', showcase, 'caption']))
        );
    }
    if (strong.textContent) cap.append(strong);
    if (!short) {
        if (strong.textContent) cap.append(document.createElement('br'));
        cap.append(technical ? document.createTextNode(axesSummary(axes)) : axesLine(gen, axes));
    }
    fig.append(cap);

    if (onClick) {
        // Un clic sur la légende ouvre aussi l'image ; le bouton y arrive par propagation
        fig.classList.add('clickable');
        fig.addEventListener('click', () => onClick({ seed, overrides, axes }));
    }
    // Dans une liste (vitrine, anatomie, exploration des galeries ; RGAA 9.3) : un élément par image
    if (container.tagName === 'UL') container.append(document.createElement('li'));
    (container.tagName === 'UL' ? container.lastElementChild : container).append(fig);
    return fig;
}

/**
 * Anatomie : pour chaque axe, une grille dont chaque ligne est une graine et
 * chaque colonne une valeur de l'axe (en ligne seul l'axe varie, en colonne seule la graine).
 */
export function renderAnatomy(
    container,
    gen,
    { seed = 'anatomie', perValue = 3, onClick, heading = 'h3' } = {}
) {
    container.innerHTML = '';
    const seeds = Array.from({ length: perValue }, (_, k) => (k === 0 ? seed : `${seed}-${k + 1}`));
    for (const [name, axis] of Object.entries(gen.axes ?? {})) {
        const samples = axisSamples(axis);
        const h = document.createElement(heading);
        h.className = 'axis-title';
        h.append(authorText('span', gen, ['axes', name, 'label']));
        const meta = document.createElement('small');
        const count = bindI18n(document.createElement('span'), s => {
            s.textContent = t('card.valuesCount', { count: samples.length });
        });
        meta.append(' ', count);
        if (axis.description)
            meta.append(' · ', authorText('span', gen, ['axes', name, 'description']));
        h.append(meta);
        const grid = document.createElement('ul');
        grid.className = 'anat';
        grid.dataset.values = samples.length;
        container.append(h, grid);
        for (const s of seeds) {
            samples.forEach((v, i) => {
                const fig = renderCard(
                    grid,
                    gen,
                    s,
                    { [name]: v },
                    { captionAxis: name, short: true, size: THUMB, onClick }
                );
                if (i === 0) fig.classList.add('group-start');
            });
        }
    }
    layoutAnatomy(container);
}

/** Colonnes alignées : un groupe = toutes les valeurs d'un axe pour une graine. */
export function layoutAnatomy(container, { minThumb = 190, minCompact = 115 } = {}) {
    const width = container.clientWidth;
    for (const grid of container.querySelectorAll('.anat')) {
        const values = Number(grid.dataset.values);
        const groups = Math.max(1, Math.floor(width / (values * minThumb)));
        const cols =
            values * minCompact > width
                ? Math.max(1, Math.floor(width / minThumb))
                : values * groups;
        grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    }
}

export function renderExploration(
    container,
    gen,
    { count = 32, offset = 0, onClick, technical = false } = {}
) {
    container.innerHTML = '';
    for (let i = 0; i < count; i++)
        renderCard(container, gen, `${gen.id}-${offset + i}`, {}, { onClick, technical });
}

/** Rendu haute définition pour l'agrandissement et l'export PNG. */
export function renderLarge(canvas, gen, seed, overrides = {}) {
    return renderGenerator(canvas, gen, seed, overrides);
}

// ---------------------------------------------------------------------------
// EXPORT AU FORMAT CHOISI (agrandissement)
// ---------------------------------------------------------------------------

/** Formats proposés à l'export ; le premier est celui de l'agrandissement par défaut. */
export const EXPORT_FORMATS = [
    { id: 'cover', width: 1200, height: 750 },
    { id: 'share', width: 1200, height: 630 },
    { id: 'square', width: 3000, height: 3000 },
    { id: 'desktop', width: 3840, height: 2160 },
    { id: 'phone', width: 1170, height: 2532 },
    { id: 'a4-landscape', width: 3508, height: 2480 },
    { id: 'a4-portrait', width: 2480, height: 3508 },
];

/** Côté maximal d'une image exportée « sur mesure » (comme dans le Labo). */
export const MAX_EXPORT_SIZE = 8000;

/**
 * Taille d'aperçu d'une image : mêmes proportions, côté le plus long réduit à `max`. Les
 * formes suivent la taille du canvas : l'aperçu a la composition de l'image exportée.
 */
export function previewSize(width, height, max = 1200) {
    const scale = Math.min(1, max / Math.max(width, height));
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** Dimension saisie (largeur ou hauteur) : entier de 1 à MAX_EXPORT_SIZE, sinon null. */
export function parseSize(value) {
    const text = String(value ?? '').trim();
    if (!/^\d+$/.test(text)) return null;
    const n = Number(text);
    return n >= 1 && n <= MAX_EXPORT_SIZE ? n : null;
}

/** Graine utilisable dans un nom de fichier : « /blog/x » → « blog-x ». */
export function seedSlug(seed) {
    return String(seed ?? '')
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}_.]+/gu, '-')
        .replace(/^[-.]+|[-.]+$/g, '')
        .slice(0, 80)
        .replace(/[-.]+$/, '');
}

/** Nom du fichier exporté : <id>-<graine>-<largeur>x<hauteur>.<type> (id et graine nettoyés). */
export function exportFileName(gen, seed, width, height, type = 'png') {
    const id = seedSlug(gen.id) || 'visualseed';
    const parts = [id, seedSlug(seed), `${width}x${height}`].filter(Boolean);
    return `${parts.join('-')}.${type}`;
}

export { VisualSeed };
