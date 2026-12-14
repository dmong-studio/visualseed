// Serveur local de développement : sert le site et permet au Labo de publier
// un générateur dans generators/ (fichier + index.json).
//
//   node tools/serve.mjs            → http://localhost:8080   (PORT=… pour changer)
//
// N'écoute que sur 127.0.0.1. Sans ce serveur (python -m http.server, hébergement
// statique…), le Labo propose le téléchargement du JSON à la place.
//
// Protections : seuls les noms d'hôte localhost et
// 127.0.0.1 sur le port du serveur sont servis (rebinding DNS) ; les fichiers qui ne font pas
// partie du site ne sont pas servis (dossiers et fichiers en point, documentation/,
// node_modules/, publication/, fichiers .bak) ; une publication ne vient que d'une page de ce
// serveur, et les publications sont écrites l'une après l'autre.
//
// Langue des réponses (messages du serveur et du validateur) : celle de l'en-tête
// Accept-Language de la requête (le Labo y met la langue de son interface), sinon l'anglais.
import { createServer } from 'node:http';
import { readFile, writeFile, rename, realpath, rm } from 'node:fs/promises';
import { extname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
    '.png': 'image/png',
    '.md': 'text/markdown; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
};
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_BODY = 2 * 1024 * 1024;
/**
 * Au-delà de MAX_BODY, le reste du corps est lu sans être gardé, pour que le client reçoive
 * la réponse 413 (une connexion coupée en pleine émission la lui ferait perdre). Au-delà de
 * MAX_DRAIN, la réponse 413 part aussitôt et la connexion est coupée après elle.
 */
const MAX_DRAIN = 32 * 1024 * 1024;

/** Dossiers de premier niveau qui ne font pas partie du site (comparés en minuscules). */
const PRIVATE_DIRS = new Set(['documentation', 'node_modules', 'publication']);

const json = (res, status, body, headers = {}) =>
    res
        .writeHead(status, { 'Content-Type': 'application/json', ...headers })
        .end(JSON.stringify(body));

/** Corps de la requête (texte), ou null s'il dépasse MAX_BODY. */
function readBody(req) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        const onData = c => {
            size += c.length;
            if (size <= MAX_BODY) chunks.push(c);
            else if (size > MAX_DRAIN) {
                req.off('data', onData);
                req.pause();
                resolve(null);
            }
        };
        req.on('data', onData);
        req.on('end', () =>
            resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8'))
        );
        req.on('error', reject);
    });
}

/**
 * Chemin relatif à la racine qui fait partie du site : aucun segment qui commence par un point
 * (.git, .env, .github…), pas de dossier privé au premier niveau, pas de fichier .bak. Les
 * comparaisons ignorent la casse (disques Windows et macOS) ; les autres graphies d'un même
 * fichier (points ou espaces finaux, noms courts de Windows) sont ramenées au vrai nom par
 * realpath avant un second contrôle.
 */
export function isSitePath(relativePath) {
    const segments = relativePath.split(/[\\/]+/).filter(Boolean);
    return (
        !segments.some(s => s.startsWith('.')) &&
        !PRIVATE_DIRS.has(segments[0]?.toLowerCase()) &&
        !relativePath.toLowerCase().endsWith('.bak')
    );
}

/** Écrit un fichier d'un coup : fichier temporaire (nom en point, jamais servi), puis renommé. */
async function writeAtomic(path, text) {
    const dir = join(path, '..');
    const temp = join(dir, `.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
    await writeFile(temp, text);
    // Sous Windows, le renommage échoue si un autre programme (antivirus, éditeur) tient le
    // fichier ouvert à cet instant : quelques nouveaux essais
    for (let attempt = 0; ; attempt++) {
        try {
            return await rename(temp, path);
        } catch (e) {
            if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
                await rm(temp, { force: true });
                throw e;
            }
            await new Promise(resolve => setTimeout(resolve, 50 * (attempt + 1)));
        }
    }
}

/** Langues d'un en-tête Accept-Language, par ordre de préférence (« fr-FR,fr;q=0.9,en;q=0.8 »). */
export function acceptedLanguages(header = '') {
    return String(header)
        .split(',')
        .map((part, i) => {
            const [tag, ...params] = part.trim().split(';');
            const q = params.map(p => p.trim()).find(p => p.startsWith('q='));
            return { tag: tag.trim(), q: q ? Number(q.slice(2)) : 1, i };
        })
        .filter(l => l.tag && l.tag !== '*' && l.q > 0)
        .sort((a, b) => b.q - a.q || a.i - b.i)
        .map(l => l.tag);
}

/**
 * Démarre le serveur ; `root` = racine du site (contient generators/). `extraFiles` : fichiers
 * servis en plus, { '/adresse': 'chemin absolu' } ; seul le lanceur des tests navigateur s'en
 * sert (axe-core, pris dans node_modules/, qui reste refusé pour tout le reste).
 */
export async function startServer({
    root = fileURLToPath(new URL('../', import.meta.url)),
    port = 8080,
    extraFiles = {},
} = {}) {
    const rootDir = normalize(root.endsWith(sep) ? root : root + sep);
    // Racine sous son vrai nom (le dossier temporaire de Windows peut avoir un nom court)
    const realRoot = await realpath(rootDir);
    const load = path => import(pathToFileURL(join(rootDir, path)).href);
    const { validateGenerator, RESERVED_IDS } = await load('js/generator.js');
    const { translate, detectLocale } = await load('js/i18n.js');
    const localeOf = req =>
        detectLocale({ languages: acceptedLanguages(req.headers['accept-language']) });

    // Seules les pages servies par ce serveur peuvent publier : un navigateur envoie
    // toujours l'en-tête Origin avec un POST, et une page d'un autre site ouverte
    // pendant que le serveur tourne serait sinon en mesure d'écrire dans generators/.
    // Sans en-tête Origin (client hors navigateur : tests, curl), la requête est acceptée.
    function sameOrigin(req) {
        const origin = req.headers.origin;
        if (origin === undefined) return true;
        try {
            const { protocol, hostname, port } = new URL(origin);
            return (
                protocol === 'http:' &&
                ['localhost', '127.0.0.1'].includes(hostname) &&
                Number(port) === server.address().port
            );
        } catch {
            return false;
        }
    }

    // Nom d'hôte demandé : localhost ou 127.0.0.1, sur le port du serveur. Une page d'un autre
    // site dont le nom serait ensuite résolu vers 127.0.0.1 (rebinding DNS) envoie son propre
    // nom : elle est refusée et ne peut rien lire.
    function knownHost(req) {
        const { port } = server.address();
        const host = String(req.headers.host ?? '').toLowerCase();
        const names = ['localhost', '127.0.0.1'];
        return names.some(n => host === `${n}:${port}` || (port === 80 && host === n));
    }

    // Publications l'une après l'autre : lire, compléter puis réécrire l'index sans qu'une
    // autre publication s'intercale (sinon l'une des deux entrées est perdue).
    let queue = Promise.resolve();
    const oneAtATime = task => {
        const run = queue.then(task);
        queue = run.catch(() => {});
        return run;
    };

    async function writeGenerator(gen) {
        const dir = join(rootDir, 'generators');
        await writeAtomic(join(dir, `${gen.id}.json`), JSON.stringify(gen, null, 2) + '\n');
        const indexPath = join(dir, 'index.json');
        const index = JSON.parse(await readFile(indexPath, 'utf8'));
        const created = !index.includes(gen.id);
        if (created) {
            index.push(gen.id);
            await writeAtomic(indexPath, JSON.stringify(index) + '\n');
        }
        return created;
    }

    async function publish(req, res) {
        const locale = localeOf(req);
        const tr = (key, params) => translate(locale, `server.${key}`, params);
        if (!sameOrigin(req)) {
            return json(res, 403, { ok: false, issues: [tr('forbidden')] });
        }
        const text = await readBody(req);
        if (text === null) {
            // Corps trop gros : la réponse part d'abord, la connexion est fermée ensuite
            res.on('finish', () => req.destroy());
            return json(res, 413, { ok: false, issues: [tr('tooLarge')] }, { Connection: 'close' });
        }
        let gen;
        try {
            gen = JSON.parse(text);
        } catch (e) {
            return json(res, 400, { ok: false, issues: [tr('badJson', { message: e.message })] });
        }
        if (!ID_PATTERN.test(gen?.id ?? '')) {
            return json(res, 400, { ok: false, issues: [tr('badId')] });
        }
        if (RESERVED_IDS.includes(gen.id)) {
            return json(res, 400, { ok: false, issues: [tr('reservedId', { id: gen.id })] });
        }
        const issues = validateGenerator(gen, { locale });
        if (issues.length) return json(res, 422, { ok: false, issues });

        const created = await oneAtATime(() => writeGenerator(gen));
        return json(res, 200, { ok: true, created, path: `generators/${gen.id}.json` });
    }

    const notFound = (req, res) =>
        res
            .writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
            .end(translate(localeOf(req), 'server.notFound'));

    async function serveFile(req, res, pathname) {
        let decoded;
        try {
            decoded = decodeURIComponent(pathname);
        } catch {
            return json(res, 400, { ok: false });
        }
        // Octet nul, « : » (flux de données alternatifs de Windows : « fichier::$DATA »)
        if (/[\0:]/.test(decoded)) return notFound(req, res);
        let path = normalize(join(rootDir, decoded));
        if (!path.startsWith(rootDir)) return res.writeHead(403).end();
        if (path.endsWith(sep)) path = join(path, 'index.html');
        if (!isSitePath(relative(rootDir, path))) return notFound(req, res);
        // Vrai nom du fichier (casse, points finaux, noms courts, liens) : contrôlé à son tour
        const real = await realpath(path);
        const inRoot = relative(realRoot, real);
        if (inRoot.startsWith('..') || isAbsolute(inRoot) || !isSitePath(inRoot))
            return notFound(req, res);
        const body = await readFile(real);
        res.writeHead(200, {
            'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
            'Cache-Control': 'no-store',
        }).end(body);
    }

    const server = createServer(async (req, res) => {
        try {
            if (!knownHost(req)) {
                return res
                    .writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
                    .end(translate(localeOf(req), 'server.badHost'));
            }
            const url = new URL(req.url, 'http://localhost');
            if (url.pathname === '/api/ping') return json(res, 200, { ok: true, publish: true });
            if (url.pathname === '/api/generators' && req.method === 'POST')
                return await publish(req, res);
            if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false });
            if (Object.hasOwn(extraFiles, url.pathname)) {
                const path = extraFiles[url.pathname];
                return res
                    .writeHead(200, {
                        'Content-Type':
                            TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
                        'Cache-Control': 'no-store',
                    })
                    .end(await readFile(path));
            }
            return await serveFile(req, res, url.pathname);
        } catch (e) {
            if (['ENOENT', 'EISDIR', 'ENOTDIR', 'ENAMETOOLONG', 'EINVAL'].includes(e.code))
                return notFound(req, res);
            // Détail (chemins du disque compris) dans la console seulement
            console.error(e);
            if (!res.headersSent)
                json(res, 500, {
                    ok: false,
                    issues: [translate(localeOf(req), 'server.internal')],
                });
        }
    });
    await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
    const server = await startServer({ port: Number(process.env.PORT) || 8080 });
    const { port } = server.address();
    // Console : langue de la machine (i18n.js lit celle de Node), sinon l'anglais
    const { t } = await import('../js/i18n.js');
    console.log(`VisualSeed`);
    console.log(`  ${t('server.galleries', { url: `http://localhost:${port}/` })}`);
    console.log(`  ${t('server.lab', { url: `http://localhost:${port}/lab.html` })}`);
}
