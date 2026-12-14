// Chaîne Labo → générateur → galerie : patches/targets, conversion des générateurs
// existants (rendu identique), serveur de publication.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    readFileSync,
    readdirSync,
    writeFileSync,
    mkdtempSync,
    mkdirSync,
    cpSync,
    rmSync,
    existsSync,
} from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VisualSeed } from '../js/VisualSeed.js';
import {
    resolveGenerator,
    validateGenerator,
    toPatchForm,
    diffOptions,
    mergePatch,
} from '../js/generator.js';
import { makeCanvas, hashLog } from './mock-canvas.mjs';
import { startServer, acceptedLanguages } from '../tools/serve.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('serveur : langues de l’en-tête Accept-Language, par préférence', () => {
    assert.deepEqual(acceptedLanguages('fr-FR,fr;q=0.9,en;q=0.8'), ['fr-FR', 'fr', 'en']);
    assert.deepEqual(acceptedLanguages('en;q=0.5, de, fr;q=0.7'), ['de', 'fr', 'en']);
    assert.deepEqual(acceptedLanguages('*'), []);
    assert.deepEqual(acceptedLanguages('fr;q=0, en'), ['en']);
    assert.deepEqual(acceptedLanguages(undefined), []);
});
const load = id => JSON.parse(readFileSync(join(root, 'generators', `${id}.json`), 'utf8'));
const ids = JSON.parse(readFileSync(join(root, 'generators', 'index.json'), 'utf8'));

const offscreen = [];
VisualSeed.createCanvas = (w, h) => {
    const c = makeCanvas(w, h);
    offscreen.push(c);
    return c;
};
const renderHash = (gen, seed, overrides) => {
    offscreen.length = 0;
    const main = makeCanvas();
    VisualSeed.render(main, seed, resolveGenerator(gen, seed, overrides).doc);
    return [main, ...offscreen].map(c => hashLog(c.log)).join('|');
};

test("diff puis patch redonne l'objet modifié (ajout, modification, suppression)", () => {
    const base = {
        density: 5,
        styles: { fill: true, outline: false },
        palette: 'nuit',
        shapes: { lines: { usage: 1 } },
    };
    const current = {
        density: 8,
        styles: { fill: true },
        shapes: { circles: { usage: 2 } },
        layerFill: 'accent',
    };
    const patch = diffOptions(base, current);
    assert.deepEqual(mergePatch(structuredClone(base), patch), current);
    assert.deepEqual(diffOptions(base, structuredClone(base)), {});
});

test("patches et targets : résolution d'un générateur au format Labo", () => {
    const gen = {
        id: 'essai',
        title: 'Essai',
        lang: 'fr',
        engineVersion: 2,
        layers: [
            { id: 'fond', density: 5, palette: 'nuit' },
            { id: 'voile', presence: 0 },
        ],
        axes: {
            ambiance: {
                label: 'Ambiance',
                values: { nuit: 1, jour: 1 },
                patches: { jour: { fond: { palette: 'aube' }, voile: { presence: 100 } } },
            },
            densite: {
                label: 'Densité',
                range: { min: 2, max: 9, step: 1 },
                targets: [{ layer: 'fond', path: 'density' }],
            },
        },
        showcase: [{ seed: 's', axes: { ambiance: 'jour' } }],
    };
    assert.deepEqual(validateGenerator(gen), []);
    const nuit = resolveGenerator(gen, 's', { ambiance: 'nuit', densite: 4 }).doc;
    const jour = resolveGenerator(gen, 's', { ambiance: 'jour', densite: 7 }).doc;
    assert.deepEqual(nuit.layers[0], { id: 'fond', density: 4, palette: 'nuit' });
    assert.deepEqual(jour.layers, [
        { id: 'fond', density: 7, palette: 'aube' },
        { id: 'voile', presence: 100 },
    ]);
    assert.equal(gen.layers[0].density, 5, 'le générateur source ne doit pas être modifié');
});

test('le validateur signale un patch vers un calque inconnu et un axe vide', () => {
    const gen = {
        id: 'x',
        title: 'X',
        lang: 'fr',
        engineVersion: 2,
        layers: [{ id: 'fond' }],
        axes: {
            a: { label: 'A', values: { u: 1 }, patches: { u: { fantome: { density: 2 } } } },
            vide: { label: 'Vide', values: {}, patches: { z: { fond: {} } } },
        },
    };
    const issues = validateGenerator(gen, { locale: 'fr' });
    assert.ok(issues.some(i => i.includes('"fantome" inconnu')));
    assert.ok(issues.some(i => i.includes('aucune valeur')));
    const english = validateGenerator(gen, { locale: 'en' });
    assert.ok(english.some(i => i.includes('axis "a" / u: unknown layer "fantome"')));
    assert.ok(english.some(i => i.includes('axis "vide": no values')));
});

test('conversion vers le format Labo : rendu identique pour chaque générateur publié', () => {
    for (const id of ids) {
        const gen = load(id);
        const converted = toPatchForm(gen);
        assert.deepEqual(validateGenerator(converted), [], id);
        assert.ok(!JSON.stringify(converted).includes('"$axis"'), `${id} : placeholders restants`);
        for (let i = 0; i < 40; i++) {
            assert.equal(
                renderHash(converted, `c${i}`),
                renderHash(gen, `c${i}`),
                `${id} graine c${i}`
            );
        }
        for (const s of gen.showcase) {
            assert.equal(
                renderHash(converted, s.seed, s.axes),
                renderHash(gen, s.seed, s.axes),
                `${id} vitrine ${s.seed}`
            );
        }
    }
});

test("serveur : publication validée, écrite et ajoutée à l'index", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'visualseed-'));
    try {
        cpSync(join(root, 'package.json'), join(dir, 'package.json')); // "type": "module"
        cpSync(join(root, 'js'), join(dir, 'js'), { recursive: true });
        mkdirSync(join(dir, 'generators'));
        cpSync(join(root, 'generators', 'index.json'), join(dir, 'generators', 'index.json'));
        const server = await startServer({ root: dir, port: 0 });
        const url = `http://127.0.0.1:${server.address().port}`;
        const post = body =>
            fetch(`${url}/api/generators`, { method: 'POST', body: JSON.stringify(body) });
        try {
            const ping = await (await fetch(`${url}/api/ping`)).json();
            assert.equal(ping.publish, true);

            const bad = await post({ id: 'Mauvais Id', title: 'x' });
            assert.equal(bad.status, 400);

            const invalid = await post({
                id: 'incomplet',
                title: 'Incomplet',
                engineVersion: 2,
                layers: [],
            });
            assert.equal(invalid.status, 422);
            assert.ok((await invalid.json()).issues.length > 0);

            // Langue des réponses : celle de l'en-tête Accept-Language (le Labo y met la sienne)
            const inLanguage = (body, language) =>
                fetch(`${url}/api/generators`, {
                    method: 'POST',
                    headers: { 'Accept-Language': language },
                    body: JSON.stringify(body),
                }).then(r => r.json());
            const incomplete = {
                id: 'incomplet',
                title: 'Incomplet',
                engineVersion: 2,
                layers: [],
            };
            assert.ok((await inLanguage(incomplete, 'fr')).issues.includes('aucun calque'));
            assert.ok(
                (await inLanguage(incomplete, 'en-GB,fr;q=0.5')).issues.includes('no layers')
            );
            assert.ok(
                (await inLanguage(incomplete, 'de,fr;q=0.8')).issues.includes('aucun calque')
            );
            assert.match((await inLanguage({ id: 'X' }, 'fr')).issues[0], /^id invalide/);
            assert.match((await inLanguage({ id: 'X' }, 'en')).issues[0], /^invalid id/);
            assert.match((await post({ id: 'X' }).then(r => r.json())).issues[0], /^invalid id/);
            const missing = await fetch(`${url}/absent.html`, {
                headers: { 'Accept-Language': 'fr' },
            });
            assert.equal(missing.status, 404);
            assert.equal(await missing.text(), 'introuvable');

            const gen = {
                id: 'essai-publie',
                title: 'Essai',
                lang: 'fr',
                engineVersion: 2,
                layers: [{ id: 'fond', density: 3 }],
                axes: {},
                showcase: [],
            };
            const ok = await post(gen);
            assert.equal(ok.status, 200);
            assert.deepEqual(await ok.json(), {
                ok: true,
                created: true,
                path: 'generators/essai-publie.json',
            });
            assert.deepEqual(
                JSON.parse(readFileSync(join(dir, 'generators', 'essai-publie.json'), 'utf8')),
                gen
            );
            const index = JSON.parse(readFileSync(join(dir, 'generators', 'index.json'), 'utf8'));
            assert.equal(index.filter(i => i === 'essai-publie').length, 1);

            const again = await (await post(gen)).json();
            assert.equal(again.created, false);

            const escape = await fetch(`${url}/..%2F..%2Fsecret.txt`);
            assert.ok([403, 404].includes(escape.status));

            // Une page d'un autre site ne peut pas publier ; une page du serveur, si
            const intrus = { ...gen, id: 'intrus' };
            const foreign = await fetch(`${url}/api/generators`, {
                method: 'POST',
                headers: { Origin: 'http://exemple.invalid' },
                body: JSON.stringify(intrus),
            });
            assert.equal(foreign.status, 403);
            assert.match((await foreign.json()).issues[0], /^publication refused/);
            assert.ok(!existsSync(join(dir, 'generators', 'intrus.json')));
            const sameSite = await fetch(`${url}/api/generators`, {
                method: 'POST',
                headers: { Origin: url.replace('127.0.0.1', 'localhost') },
                body: JSON.stringify(intrus),
            });
            assert.equal(sameSite.status, 200);
        } finally {
            server.close();
        }
        assert.ok(
            !existsSync(join(root, 'generators', 'essai-publie.json')),
            'le dépôt ne doit pas être touché'
        );
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Serveur local, revérification du 20 novembre 2026 : F4, F5, F6
// ---------------------------------------------------------------------------

/** Copie minimale du site dans un dossier temporaire, avec des fichiers qui ne doivent pas sortir. */
function siteCopy() {
    const dir = mkdtempSync(join(tmpdir(), 'visualseed-'));
    cpSync(join(root, 'package.json'), join(dir, 'package.json'));
    cpSync(join(root, 'js'), join(dir, 'js'), { recursive: true });
    mkdirSync(join(dir, 'generators'));
    cpSync(join(root, 'generators', 'index.json'), join(dir, 'generators', 'index.json'));
    const put = (path, text) => {
        mkdirSync(join(dir, path, '..'), { recursive: true });
        writeFileSync(join(dir, path), text);
    };
    put('index.html', '<!doctype html><title>site</title>');
    put('tests/browser/page.html', 'test');
    put('.git/config', 'secret');
    put('.git/HEAD', 'ref: refs/heads/main');
    put('.env', 'secret');
    put('generators/.brouillon.json', 'secret');
    put('documentation/notes.md', 'secret');
    put('node_modules/prettier/package.json', 'secret');
    put('publication/notes.md', 'secret');
    put('js/VisualSeed.js.bak', 'secret');
    put('js/ancien.BAK', 'secret');
    return dir;
}

/**
 * Requête HTTP brute (node:net) : le chemin et l'en-tête Host partent tels quels, sans être
 * normalisés par le client. Rend { status, headers, body }.
 */
function rawRequest(
    port,
    { method = 'GET', path = '/', host = `localhost:${port}`, headers = [], body = '' }
) {
    return new Promise((resolve, reject) => {
        const socket = connect(port, '127.0.0.1');
        const chunks = [];
        socket.on('data', c => chunks.push(c));
        socket.on('error', reject);
        socket.on('close', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const [head, ...rest] = text.split('\r\n\r\n');
            resolve({
                status: Number(head.split(' ')[1]) || 0,
                head,
                body: rest.join('\r\n\r\n'),
            });
        });
        const lines = [
            `${method} ${path} HTTP/1.1`,
            ...(host === null ? [] : [`Host: ${host}`]),
            'Connection: close',
            ...headers,
        ];
        if (body) lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
        // Connection: close : le serveur ferme après sa réponse (un end() ici le ferait plus tôt)
        socket.write(`${lines.join('\r\n')}\r\n\r\n${body}`);
    });
}

const validGen = id => ({
    id,
    title: `Essai ${id}`,
    lang: 'fr',
    engineVersion: 2,
    layers: [{ id: 'fond', density: 3 }],
    axes: {},
    showcase: [],
});

test('serveur (F4) : en-tête Host contrôlé, fichiers hors du site refusés', async () => {
    const dir = siteCopy();
    const server = await startServer({ root: dir, port: 0 });
    const { port } = server.address();
    const get = (path, host) => rawRequest(port, { path, host });
    try {
        // Noms d'hôte de la machine : servis
        for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `LOCALHOST:${port}`]) {
            const ok = await get('/index.html', host);
            assert.equal(ok.status, 200, host);
            assert.match(ok.body, /<title>site<\/title>/);
        }
        assert.equal((await get('/tests/browser/page.html')).status, 200, 'tests/ reste servi');
        // Rebinding DNS : un nom étranger, ou l'adresse sur un autre port, est refusé
        for (const host of [
            `attaquant.example:${port}`,
            'attaquant.example',
            `localhost:${port + 1}`,
            `localhost.attaquant.example:${port}`,
            `127.0.0.1.nip.io:${port}`,
            `[::1]:${port}`,
            '',
            null,
        ]) {
            for (const path of ['/.git/HEAD', '/index.html', '/api/ping']) {
                const r = await get(path, host);
                assert.equal(r.status, 400, `${host} ${path}`);
                assert.ok(!r.body.includes('refs/heads'), host);
            }
        }
        const post = await rawRequest(port, {
            method: 'POST',
            path: '/api/generators',
            host: `attaquant.example:${port}`,
            body: JSON.stringify(validGen('intrus')),
        });
        assert.equal(post.status, 400);
        assert.ok(!existsSync(join(dir, 'generators', 'intrus.json')));
        // Fichiers qui ne font pas partie du site : introuvables, quelle que soit la graphie
        for (const path of [
            '/.git/config',
            '/.git/HEAD',
            '/%2egit/HEAD',
            '/js/../.git/HEAD',
            '/js/%2e%2e/.git/HEAD',
            '/.git/',
            '/.env',
            '/generators/.brouillon.json',
            '/documentation/notes.md',
            '/Documentation/notes.md',
            '/DOCUMENTATION/notes.md',
            '/documentation./notes.md',
            '/documentation%20/notes.md',
            '/node_modules/prettier/package.json',
            '/publication/notes.md',
            '/js/VisualSeed.js.bak',
            '/js/ancien.BAK',
            '/js/VisualSeed.js.bak.',
            '/js/VisualSeed.js.bak::$DATA',
            '/documentation/notes.md::$DATA',
        ]) {
            const r = await get(path);
            assert.ok([403, 404].includes(r.status), `${path} → ${r.status}`);
            assert.ok(!r.body.includes('secret') && !r.body.includes('refs/heads'), path);
        }
        // Erreur interne : message générique, sans chemin du disque
        for (const path of ['/%00', '/a%00b.html', '/%E0%A4%A']) {
            const r = await get(path);
            assert.ok([400, 404].includes(r.status), `${path} → ${r.status}`);
            assert.ok(!r.body.includes(dir) && !r.body.includes(tmpdir()), r.body);
        }
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('serveur (F4) : corps trop gros, réponse 413 avant de couper', async () => {
    const dir = siteCopy();
    const server = await startServer({ root: dir, port: 0 });
    const url = `http://127.0.0.1:${server.address().port}`;
    try {
        const big = JSON.stringify({ ...validGen('gros'), title: 'x'.repeat(3 * 1024 * 1024) });
        const res = await fetch(`${url}/api/generators`, {
            method: 'POST',
            headers: { 'Accept-Language': 'fr' },
            body: big,
        });
        assert.equal(res.status, 413);
        assert.deepEqual(await res.json(), {
            ok: false,
            issues: ['corps de la requête trop volumineux'],
        });
        assert.ok(!existsSync(join(dir, 'generators', 'gros.json')));
        // Le serveur répond toujours ensuite
        assert.equal((await fetch(`${url}/api/ping`)).status, 200);
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('serveur (F5) : l’identifiant « index » est refusé, la liste des galeries reste intacte', async () => {
    const dir = siteCopy();
    const server = await startServer({ root: dir, port: 0 });
    const url = `http://127.0.0.1:${server.address().port}`;
    const indexPath = join(dir, 'generators', 'index.json');
    const before = readFileSync(indexPath, 'utf8');
    try {
        for (const [language, message] of [
            ['fr', /^id "index" réservé/],
            ['en', /^id "index" is reserved/],
        ]) {
            const res = await fetch(`${url}/api/generators`, {
                method: 'POST',
                headers: { 'Accept-Language': language },
                body: JSON.stringify(validGen('index')),
            });
            assert.equal(res.status, 400);
            assert.match((await res.json()).issues[0], message);
        }
        assert.equal(readFileSync(indexPath, 'utf8'), before);
        // Publier ensuite marche toujours
        const ok = await fetch(`${url}/api/generators`, {
            method: 'POST',
            body: JSON.stringify(validGen('apres-index')),
        });
        assert.equal(ok.status, 200);
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('serveur (F6) : 12 publications simultanées, toutes dans l’index', async () => {
    const dir = siteCopy();
    const server = await startServer({ root: dir, port: 0 });
    const url = `http://127.0.0.1:${server.address().port}`;
    const indexPath = join(dir, 'generators', 'index.json');
    const before = JSON.parse(readFileSync(indexPath, 'utf8'));
    try {
        const ids12 = Array.from({ length: 12 }, (_, i) => `simultane-${i + 1}`);
        const responses = await Promise.all(
            ids12.map(id =>
                fetch(`${url}/api/generators`, {
                    method: 'POST',
                    body: JSON.stringify(validGen(id)),
                })
            )
        );
        assert.deepEqual(
            responses.map(r => r.status),
            ids12.map(() => 200)
        );
        const index = JSON.parse(readFileSync(indexPath, 'utf8'));
        assert.deepEqual(index.slice(0, before.length), before, 'galeries existantes gardées');
        assert.deepEqual([...index.slice(before.length)].sort(), [...ids12].sort());
        for (const id of ids12) assert.ok(existsSync(join(dir, 'generators', `${id}.json`)), id);
        // Aucun fichier temporaire laissé dans generators/
        assert.deepEqual(
            readdirSync(join(dir, 'generators')).filter(
                f => !f.endsWith('.json') || f.startsWith('.')
            ),
            ['.brouillon.json']
        );
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
