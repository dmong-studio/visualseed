// Lance les tests navigateur (tests/browser/*.test.html) dans Chrome/Edge headless.
// Usage : node tests/run-browser.mjs   (CHROME_PATH pour forcer le navigateur)
// Chaque page de test écrit ses résultats ("PASS …" / "FAIL …") dans <pre id="out">.
import { readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tools/serve.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

const browser = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
].find(p => p && existsSync(p));
if (!browser) {
    console.error('Aucun Chrome/Edge trouvé (définir CHROME_PATH).');
    process.exit(2);
}

// axe-core (dépendance de développement) pour tests/browser/a11y.test.html : le serveur ne sert
// pas node_modules/, ce seul fichier lui est donné à part
const server = await startServer({
    root,
    port: 0,
    extraFiles: { '/__tests__/axe.min.js': join(root, 'node_modules/axe-core/axe.min.js') },
});
const port = server.address().port;

// En intégration continue (variable CI, posée par GitHub Actions), Chrome tourne sans bac à
// sable : sur Ubuntu 24.04, AppArmor peut l'empêcher de démarrer. Jamais sur un poste de travail.
const ciFlags = process.env.CI ? ['--no-sandbox'] : [];

// Budget de temps virtuel par page : Chrome relève le DOM quand il est épuisé. Le temps virtuel
// avance aussi pendant les calculs hors du fil de la page (l'export PNG de lab.test.html en prend
// de 59 à 119 s, davantage sur la machine lente de la CI) ; une page qui finit tôt ne coûte rien
// de plus, Chrome faisant défiler le temps virtuel quand elle est inactive.
const VIRTUAL_TIME_BUDGET = 600000;

const dumpDom = url =>
    new Promise(resolve =>
        execFile(
            browser,
            [
                '--headless=new',
                '--disable-gpu',
                ...ciFlags,
                `--virtual-time-budget=${VIRTUAL_TIME_BUDGET}`,
                '--dump-dom',
                url,
            ],
            { maxBuffer: 1 << 24, timeout: 900000 },
            (err, stdout) => resolve(stdout || '')
        )
    );

let failures = 0;
const pages = (await readdir(join(root, 'tests/browser'))).filter(f => f.endsWith('.test.html'));
for (const page of pages) {
    const dom = await dumpDom(`http://localhost:${port}/tests/browser/${page}`);
    const out =
        dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)?.[1] ?? 'FAIL aucun résultat (page bloquée ?)';
    const lines = out
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .trim()
        .split('\n')
        // Toute ligne qui n'est pas un « PASS » compte comme un échec et commence par « FAIL » :
        // une recherche de « FAIL » dans le journal la trouve (« en cours » : page arrêtée avant la fin).
        .map(l =>
            l.startsWith('PASS') || l.startsWith('FAIL')
                ? l
                : `FAIL ligne inattendue : ${l || '(vide)'}`
        );
    console.log(`\n${page}`);
    for (const l of lines) console.log(`  ${l}`);
    failures += lines.filter(l => !l.startsWith('PASS')).length;
}
server.close();
console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests navigateur passent');
process.exit(failures ? 1 : 0);
