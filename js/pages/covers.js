/**
 * js/pages/covers.js — script de la page Planche des vitrines (tools/couvertures.html) : les images de vitrine de chaque galerie.
 * Sorti de la page le 20 novembre 2026 (axe A1, politique de sécurité du contenu :
 * script-src 'self', aucun script écrit dans une page). Les adresses de fetch() restent
 * relatives à la page, comme avant ; seuls les imports sont relatifs à ce fichier.
 */

import { VisualSeed } from '../VisualSeed.js';
import { renderCard, authorText } from '../generator-view.js';
import { initI18n } from '../i18n.js';

initI18n();
const params = new URLSearchParams(location.search);
await VisualSeed.initTextures();
let ids = await (await fetch('../generators/index.json', { cache: 'no-store' })).json();
if (params.get('only')) ids = params.get('only').split(',');
ids = ids.slice(Number(params.get('from') ?? 0));
const rows = document.getElementById('rows');
for (const id of ids) {
    // Identifiant encodé : « ?only=../../x » reste un nom de fichier de generators/
    const gen = await (
        await fetch(`../generators/${encodeURIComponent(id)}.json`, { cache: 'no-store' })
    ).json();
    const row = document.createElement('div');
    row.className = 'row';
    const shows = (gen.showcase?.length ? gen.showcase : [{ seed: gen.id }]).slice(0, 4);
    row.style.setProperty('--n', 4);
    const meta = document.createElement('div');
    meta.className = 'meta';
    const link = Object.assign(document.createElement('a'), {
        href: `../index.html?gen=${encodeURIComponent(id)}`,
        textContent: id,
    });
    meta.append(authorText('b', gen, ['title']), link);
    row.append(meta);
    rows.append(row);
    shows.forEach((s, i) =>
        renderCard(row, gen, s.seed, s.axes ?? {}, { showcase: i, short: true, size: [320, 200] })
    );
}
document.body.dataset.ready = 'true';
