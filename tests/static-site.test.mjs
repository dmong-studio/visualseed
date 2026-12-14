// Site statique (GitHub Pages, servi depuis un sous-chemin comme /visualseed/) : chaque
// référence locale des pages et des modules est relative et vise un fichier du dépôt ;
// aucune ressource n'est chargée depuis un autre site (polices et favicon hébergés ici).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, access } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const PAGES = [
    'index.html',
    'lab.html',
    'demo.html',
    'tools/planche.html',
    'tools/couvertures.html',
    'tools/palettes.html',
];
// Seuls liens sortants permis : le dépôt du projet (pied de page de la démonstration)
const EXTERNAL_LINKS = ['https://github.com/dmong-studio/visualseed'];

const exists = path =>
    access(path).then(
        () => true,
        () => false
    );

/** Références d'une page HTML : attributs src et href, imports de ses scripts modules. */
function htmlRefs(html) {
    const refs = [];
    for (const m of html.matchAll(/\s(src|href)\s*=\s*"([^"]*)"/g))
        refs.push({ kind: m[1], ref: m[2] });
    for (const m of html.matchAll(/\bfrom\s+'([^']+)'/g)) refs.push({ kind: 'import', ref: m[1] });
    for (const m of html.matchAll(/\bimport\s+'([^']+)'/g))
        refs.push({ kind: 'import', ref: m[1] });
    return refs;
}

async function jsFiles(dir) {
    const out = [];
    for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...(await jsFiles(path)));
        else if (entry.name.endsWith('.js')) out.push(path);
    }
    return out;
}

test('pages : références locales relatives et présentes, aucune ressource externe', async () => {
    for (const page of PAGES) {
        const html = await readFile(join(root, page), 'utf8');
        for (const { kind, ref } of htmlRefs(html)) {
            if (ref.startsWith('#') || ref === '') continue;
            if (/^[a-z]+:/i.test(ref)) {
                assert.ok(
                    kind === 'href' && EXTERNAL_LINKS.includes(ref),
                    `${page} : ressource externe ${ref}`
                );
                continue;
            }
            assert.ok(!ref.startsWith('/'), `${page} : chemin absolu ${ref}`);
            const file = ref.split(/[?#]/)[0];
            assert.ok(
                await exists(join(root, dirname(page), file)),
                `${page} : ${ref} introuvable`
            );
        }
    }
});

test('pages : favicon local et, si la page a ses polices, la feuille du dépôt', async () => {
    for (const page of PAGES) {
        const html = await readFile(join(root, page), 'utf8');
        assert.match(html, /<link rel="icon" href="(\.\.\/)?assets\/favicon\.svg"/, page);
        assert.ok(!/fonts\.googleapis|fonts\.gstatic|fav\.farm/.test(html), page);
    }
    const css = await readFile(join(root, 'assets/fonts.css'), 'utf8');
    for (const m of css.matchAll(/url\('([^']+)'\)/g))
        assert.ok(await exists(join(root, 'assets', m[1])), m[1]);
    for (const font of ['inter', 'outfit', 'jetbrainsmono'])
        assert.ok(await exists(join(root, `assets/fonts/OFL-${font}.txt`)), `licence ${font}`);
});

// Politique de sécurité du contenu (axe A1, 20 novembre 2026) : GitHub Pages ne permet pas
// d'en-tête HTTP, la politique est donc déclarée par une balise <meta> dans chaque page.
const CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
].join('; ');

/** Directives d'une politique : nom → liste des sources. */
const directives = policy =>
    Object.fromEntries(
        policy
            .split(';')
            .map(d => d.trim().split(/\s+/))
            .filter(([name]) => name)
            .map(([name, ...sources]) => [name, sources])
    );

test('pages : politique de sécurité du contenu déclarée, sans script écrit dans la page', async () => {
    for (const page of PAGES) {
        const html = await readFile(join(root, page), 'utf8');
        const metas = [
            ...html.matchAll(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/gi),
        ];
        assert.equal(metas.length, 1, `${page} : une seule balise de politique`);
        const policy = metas[0][1];
        assert.equal(policy, CSP, `${page} : politique commune`);
        // La balise vient avant tout script, toute feuille de style et toute ressource
        const at = metas[0].index;
        for (const tag of ['<script', '<style', '<link'])
            assert.ok(html.indexOf(tag) > at, `${page} : ${tag} avant la politique`);
        const d = directives(policy);
        assert.deepEqual(d['script-src'], ["'self'"], `${page} : script-src`);
        for (const [name, sources] of Object.entries(d))
            assert.ok(
                !sources.some(s =>
                    /unsafe-eval|unsafe-hashes|strict-dynamic|^\*$|^https?:$/.test(s)
                ),
                `${page} : ${name} ${sources.join(' ')}`
            );
        assert.deepEqual(d['object-src'], ["'none'"], page);
        assert.deepEqual(d['base-uri'], ["'none'"], page);
        assert.deepEqual(d['connect-src'], ["'self'"], page);
        // Aucun script écrit dans la page : chaque <script> a un src (js/ ou js/pages/)
        for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
            assert.match(m[1], /\ssrc="[^"]+"/, `${page} : script sans src`);
            assert.equal(m[2].trim(), '', `${page} : script avec src et contenu`);
        }
        // Ni gestionnaire d'événement en attribut, ni adresse javascript:
        assert.ok(!/\son[a-z]+\s*=/i.test(html), `${page} : attribut on…`);
        assert.ok(!/javascript:/i.test(html), `${page} : adresse javascript:`);
    }
});

test('modules : ni eval, ni new Function, ni gestionnaire on… écrit dans un gabarit', async () => {
    for (const file of await jsFiles('js')) {
        const code = await readFile(join(root, file), 'utf8');
        assert.ok(!/\beval\s*\(|new\s+Function\s*\(/.test(code), `${file} : eval ou new Function`);
        assert.ok(
            !/setTimeout\(\s*['"`]|setInterval\(\s*['"`]/.test(code),
            `${file} : minuterie sur une chaîne`
        );
        // Un attribut on… dans du HTML construit serait refusé par la politique (script-src 'self')
        assert.ok(
            !/<[a-z][^<>`]*\son[a-z]+\s*=\s*["'`]/i.test(code),
            `${file} : attribut on… dans un gabarit`
        );
    }
});

test('modules : imports relatifs vers des fichiers présents, fetch sans chemin absolu', async () => {
    for (const file of await jsFiles('js')) {
        const code = await readFile(join(root, file), 'utf8');
        for (const m of code.matchAll(/^\s*(?:import|export)\s[^;'"`]*?\sfrom\s+'([^']+)'/gm)) {
            const ref = m[1];
            if (ref.startsWith('node:')) continue;
            assert.ok(ref.startsWith('./') || ref.startsWith('../'), `${file} : ${ref}`);
            assert.ok(
                await exists(join(root, dirname(file), ref)),
                `${relative(root, join(root, file))} : ${ref} introuvable`
            );
        }
        for (const m of code.matchAll(/fetch\(\s*[`'"]([^`'"]*)/g))
            assert.ok(!m[1].startsWith('/'), `${file} : fetch('${m[1]}')`);
    }
});
