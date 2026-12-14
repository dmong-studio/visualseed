/**
 * js/pages/swatches.js — script de la page Nuancier (tools/palettes.html) : les palettes du moteur sur une même image.
 * Sorti de la page le 20 novembre 2026 (axe A1, politique de sécurité du contenu :
 * script-src 'self', aucun script écrit dans une page). Les adresses de fetch() restent
 * relatives à la page, comme avant ; seuls les imports sont relatifs à ce fichier.
 */

import { VisualSeed } from '../VisualSeed.js';
import { paletteName } from '../generator-view.js';
import { initI18n, t, bindI18n } from '../i18n.js';

initI18n();
const sample = name => ({
    engineVersion: 2,
    layers: [
        {
            id: 'fond',
            palette: name,
            density: 9,
            layoutModes: { 'loose-grid': 100 },
            gridCols: 8,
            gridRows: 5,
            rotationMode: 'straight',
            shapes: {
                discs: { usage: 40, accentUsage: 45, foregroundUsage: 35 },
                rectangles: { usage: 30, accentUsage: 30, foregroundUsage: 40 },
                lines: {
                    usage: 15,
                    sizeLarge: 100,
                    sizeSmall: 0,
                    sizeMedium: 0,
                    accentUsage: 20,
                    foregroundUsage: 60,
                },
            },
            styles: { fill: true, outline: false, shadow: false, opacity: false },
            lineWidth: 2,
        },
        {
            id: 'voile',
            palette: name,
            density: 0.6,
            layoutModes: { 'swarm-small': 100 },
            layerOpacity: 0.5,
            shapes: {
                blob: {
                    usage: 1,
                    sizeLarge: 100,
                    sizeSmall: 0,
                    sizeMedium: 0,
                    accentUsage: 0,
                    foregroundUsage: 100,
                },
            },
            sizeMultipliers: { large: 2.2 },
            styles: { fill: true, outline: false, opacity: false },
        },
    ],
});

await VisualSeed.initTextures();
for (const [name, p] of Object.entries(VisualSeed.PALETTES)) {
    const fig = document.createElement('figure');
    const canvas = Object.assign(document.createElement('canvas'), { width: 360, height: 225 });
    VisualSeed.render(canvas, 'nuancier', sample(name));
    canvas.setAttribute('aria-hidden', 'true'); // la légende nomme la palette
    const label = document.createElement('div');
    const title = bindI18n(document.createElement('b'), b => (b.textContent = paletteName(name)));
    label.append(title, Object.assign(document.createElement('code'), { textContent: name }));
    const swatches = document.createElement('div');
    swatches.className = 'swatches';
    for (const role of ['background', 'accent', 'foreground', 'base']) {
        const swatch = document.createElement('span');
        swatch.style.background = p[role];
        swatch.setAttribute('role', 'img');
        bindI18n(swatch, s => {
            const text = t('swatches.swatch', {
                role: t(`swatches.roles.${role}`),
                color: p[role],
            });
            s.setAttribute('aria-label', text);
            s.title = text;
        });
        swatches.append(swatch);
    }
    const caption = document.createElement('figcaption');
    caption.append(label, swatches);
    fig.append(canvas, caption);
    document.getElementById(VisualSeed.paletteTone(p)).append(fig);
}
document.body.dataset.ready = 'true';
