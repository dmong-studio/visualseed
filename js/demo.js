/**
 * demo.js — contenu et extraits de code de la page de démonstration (demo.html).
 *
 * Fonctions pures, sans DOM : elles se testent sous Node (tests/demo.test.mjs). La page
 * dessine les images avec renderGenerator ; ce module dit quoi dessiner et donne le code
 * qui reproduit chaque section dans un autre site (chemins relatifs à un dossier visualseed/
 * copié à côté de la page, comme « Copier le code » de l'agrandissement).
 */

import { pickGenerator } from './generator.js';
import { jsString } from './generator-view.js';

// ---------------------------------------------------------------------------
// POCHETTES PAR DÉFAUT (A1)
// ---------------------------------------------------------------------------

/** Titres de la grille d'accueil, choisis par l'auteur le 19 novembre 2026 (ordre de la grille). */
export const COVER_TITLES = [
    'Morning Pages',
    'Side Project',
    'Lo-fi Beats',
    'Sunday Jazz',
    'Moving Checklist',
    'Coffee Shop',
    'Chord Studies',
    'Rain Sounds',
];

export const COVER_SIZE = [480, 300];

// ---------------------------------------------------------------------------
// BLOG TECHNIQUE (D1 + D3)
// ---------------------------------------------------------------------------

/** Sujet → galerie (cas d'usage D3). Clé du sujet = clé de traduction demo.blog.topics.*. */
export const TOPICS = {
    recursion: 'foret-fractale',
    graphs: 'reseau',
    optimization: 'topographie',
    async: 'ondes',
    layers: 'origami',
    types: 'cristaux',
    hardware: 'circuit',
    dependencies: 'systeme-solaire',
    symmetry: 'kaleidoscope',
    history: 'echo',
    concurrency: 'collision',
    pipelines: 'tunnel',
    layout: 'grille-primaire',
    imaging: 'newsprint',
    music: 'partition',
    randomness: 'confettis',
    pathfinding: 'labyrinthe',
    distributed: 'archipel',
};

/** Sélection calme, pour un article dont le sujet n'est pas reconnu. */
export const CALM = [
    'aurore-polaire',
    'topographie',
    'horizon',
    'skyline',
    'aube-cosmique',
    'eclipses',
    'karesansui',
    'arbre-lune',
    'synthwave',
    'foret-fractale',
];

/** Faux sommaire : adresse (graine) et sujet. Le titre affiché est demo.blog.posts.<topic>. */
export const BLOG_POSTS = [
    { address: '/blog/understanding-recursion', topic: 'recursion' },
    { address: '/blog/graph-databases-101', topic: 'graphs' },
    { address: '/blog/gradient-descent-by-hand', topic: 'optimization' },
    { address: '/blog/inside-the-event-loop', topic: 'async' },
    { address: '/blog/layered-architecture', topic: 'layers' },
    { address: '/blog/hardware-for-programmers', topic: 'hardware' },
];

export const BANNER_SIZE = [1000, 500];

/**
 * Générateur de l'en-tête d'un article : celui du sujet s'il est connu, sinon un générateur
 * de la sélection calme tiré par l'adresse. null si aucun candidat n'est dans la liste.
 */
export function blogGenerator(generators, address, topic = null) {
    const pool = TOPICS[topic] ? [TOPICS[topic]] : CALM;
    return pickGenerator(
        generators.filter(g => pool.includes(g.id)),
        address
    );
}

// ---------------------------------------------------------------------------
// SÉRIE COHÉRENTE (B3)
// ---------------------------------------------------------------------------

/** Générateurs proposés pour la série : axes imposés et palette de départ. */
export const SERIES = {
    skyline: { overrides: { rendu: 'silhouette' }, palette: 'synthwave' },
    manifesto: { overrides: { composition: 'grille' }, palette: 'nuit' },
};

export const EPISODES = 6;
export const SQUARE_SIZE = [480, 480];

export const episodeSeed = n => `episode-${n}`;

// ---------------------------------------------------------------------------
// IMAGE DU JOUR (E1)
// ---------------------------------------------------------------------------

/** Graine du jour : la date UTC au format AAAA-MM-JJ (la même partout le même jour). */
export function daySeed(date = new Date()) {
    return date.toISOString().slice(0, 10);
}

/** Une date saisie (AAAA-MM-JJ) est-elle valide ? */
export function isDaySeed(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && daySeed(d) === value;
}

// ---------------------------------------------------------------------------
// COMMENT ÇA MARCHE (C1)
// ---------------------------------------------------------------------------

export const HOW_GENERATOR = 'skyline';
export const HOW_SEED = 'skyline-1';
export const HOW_PALETTES = ['synthwave', 'retro', 'volcan', 'peche', 'nuit', 'papier-japon'];
export const HOW_SEEDS = ['a', 'b', 'c', 'd', 'e', 'f'];
/** Palette de la seconde bande (les autres axes sont ceux que tire HOW_SEED). */
export const HOW_SEEDS_PALETTE = 'synthwave';
export const STRIP_SIZE = [360, 225];

// ---------------------------------------------------------------------------
// EXTRAITS DE CODE (« Voir le code »)
// ---------------------------------------------------------------------------

const LIB = './visualseed/';

/** Lignes communes : imports et chargement de toutes les galeries. */
function loadAll(extraImports = []) {
    const names = ['pickGenerator', 'renderGenerator', ...extraImports].join(', ');
    return [
        `import { VisualSeed } from '${LIB}js/VisualSeed.js';`,
        `import { ${names} } from '${LIB}js/generator.js';`,
        '',
        `const ids = await (await fetch('${LIB}generators/index.json')).json();`,
        'const generators = await Promise.all(',
        `    ids.map(async id => (await fetch(\`${LIB}generators/\${id}.json\`)).json())`,
        ');',
        'await VisualSeed.initTextures();',
    ];
}

/** Pochettes : une carte par titre. */
export function coversSnippet(title = COVER_TITLES[0]) {
    const [w, h] = COVER_SIZE;
    return [
        ...loadAll(),
        '',
        `const title = ${jsString(title)};`,
        "const canvas = document.createElement('canvas');",
        `canvas.width = ${w};`,
        `canvas.height = ${h};`,
        'renderGenerator(canvas, pickGenerator(generators, title), title);',
        'document.body.append(canvas);',
    ].join('\n');
}

/** Blog : le générateur suit le sujet, la graine est l'adresse de la page. */
export function blogSnippet(address = BLOG_POSTS[0].address, topic = BLOG_POSTS[0].topic) {
    const [w, h] = BANNER_SIZE;
    const topics = Object.entries(TOPICS)
        .slice(0, 3)
        .map(([k, v]) => `${k}: ${jsString(v)}`)
        .join(', ');
    return [
        ...loadAll(),
        '',
        `const topics = { ${topics} /* … */ };`,
        `const calm = [${CALM.slice(0, 4).map(jsString).join(', ')} /* … */];`,
        `const seed = location.pathname; // ${jsString(address)}`,
        `const topic = ${topic && TOPICS[topic] ? jsString(topic) : 'null'};`,
        'const pool = topics[topic] ? [topics[topic]] : calm;',
        'const gen = pickGenerator(generators.filter(g => pool.includes(g.id)), seed);',
        `const canvas = document.querySelector('canvas.header'); // ${w} × ${h}`,
        'renderGenerator(canvas, gen, seed);',
    ].join('\n');
}

/** Série : un générateur, des axes imposés, la graine de chaque épisode. */
export function seriesSnippet(genId = 'skyline', palette = SERIES.skyline.palette) {
    const overrides = { palette, ...(SERIES[genId]?.overrides ?? {}) };
    const imposed = Object.entries(overrides)
        .map(([k, v]) => `${k}: ${jsString(v)}`)
        .join(', ');
    const [w, h] = SQUARE_SIZE;
    return [
        `import { VisualSeed } from '${LIB}js/VisualSeed.js';`,
        `import { renderGenerator } from '${LIB}js/generator.js';`,
        '',
        `const gen = await (await fetch('${LIB}generators/${genId}.json')).json();`,
        `for (let n = 1; n <= ${EPISODES}; n++) {`,
        "    const canvas = document.createElement('canvas');",
        `    canvas.width = ${w};`,
        `    canvas.height = ${h};`,
        `    renderGenerator(canvas, gen, \`episode-\${n}\`, { ${imposed} });`,
        '    document.body.append(canvas);',
        '}',
    ].join('\n');
}

/** Image du jour : la graine est la date. */
export function daySnippet() {
    return [
        ...loadAll(),
        '',
        'const seed = new Date().toISOString().slice(0, 10); // ' + jsString(daySeed()),
        "const canvas = document.querySelector('canvas.today');",
        'renderGenerator(canvas, pickGenerator(generators, seed), seed);',
    ].join('\n');
}

/** Comment ça marche : une palette change, puis la graine change à axes égaux. */
export function howSnippet() {
    return [
        `import { pickAxes, renderGenerator } from '${LIB}js/generator.js';`,
        '',
        `const gen = await (await fetch('${LIB}generators/${HOW_GENERATOR}.json')).json();`,
        "const canvases = document.querySelectorAll('canvas');",
        '',
        `[${HOW_PALETTES.map(jsString).join(', ')}].forEach((palette, i) =>`,
        `    renderGenerator(canvases[i], gen, ${jsString(HOW_SEED)}, { palette })`,
        ');',
        '',
        `const axes = pickAxes(gen, ${jsString(HOW_SEED)}, { palette: ${jsString(HOW_SEEDS_PALETTE)} });`,
        `[${HOW_SEEDS.map(jsString).join(', ')}].forEach((seed, i) =>`,
        '    renderGenerator(canvases[6 + i], gen, seed, axes)',
        ');',
    ].join('\n');
}
