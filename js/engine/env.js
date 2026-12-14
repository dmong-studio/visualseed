/**
 * engine/env.js — état partagé entre les versions du moteur.
 */

export const env = {
    texEngine: null,
    showDebug: false, // inscrit l'id du document sur l'image (aide au réglage)
    // Canvas hors écran pour composer les calques (surchargeable, ex. tests Node)
    createCanvas(width, height) {
        if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        return c;
    },
};

export function drawDebugId(ctx, id, width, height) {
    if (!id || !env.showDebug) return;
    ctx.save();
    ctx.font = 'bold 36px Arial';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 4;
    ctx.strokeText(id, width - 15, height - 15);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(id, width - 15, height - 15);
    ctx.restore();
}
