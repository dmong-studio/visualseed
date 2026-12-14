// Petit harnais commun aux pages de test : charge une page dans une iframe,
// exécute le scénario puis écrit les résultats dans <pre id="out">.
// `width` / `height` : taille du cadre (390 de large pour vérifier l'affichage mobile).
export function runInFrame(src, scenario, { width = 1400, height = 900 } = {}) {
    const out = [];
    const errors = [];
    const ok = (name, cond, extra = '') => {
        const detail = String(extra).replace(/\s+/g, ' ').trim(); // une ligne par résultat
        out.push(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
    };
    const frame = document.createElement('iframe');
    frame.width = width;
    frame.height = height;
    frame.src = src;
    frame.addEventListener('load', async () => {
        const w = frame.contentWindow;
        w.addEventListener('error', e => errors.push(e.message));
        w.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
        try {
            await scenario({
                w,
                d: w.document,
                ok,
                wait: ms => new Promise(r => setTimeout(r, ms)),
            });
        } catch (e) {
            errors.push(`scénario : ${e.stack}`);
        }
        ok('aucune erreur JS', errors.length === 0, errors.join(' | '));
        document.getElementById('out').textContent = out.join('\n');
    });
    document.body.appendChild(frame);
}
