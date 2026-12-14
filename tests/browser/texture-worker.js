// Web Worker de textures.test.html : prépare les textures et dessine des images dans des
// OffscreenCanvas, sans `document`, puis renvoie leurs pixels.
import { VisualSeed } from '../../js/VisualSeed.js';
import { resolveGenerator } from '../../js/generator.js';
import { env } from '../../js/engine/env.js';

self.onmessage = async ({ data: { cases, width, height } }) => {
    try {
        await VisualSeed.initTextures();
        const images = cases.map(({ gen, seed, axes }) => {
            const canvas = new OffscreenCanvas(width, height);
            VisualSeed.render(canvas, seed, resolveGenerator(gen, seed, axes).doc);
            return canvas.getContext('2d').getImageData(0, 0, width, height).data;
        });
        self.postMessage(
            {
                images,
                textures: Object.keys(env.texEngine.cache).length,
                hasDocument: typeof document !== 'undefined',
            },
            images.map(p => p.buffer)
        );
    } catch (e) {
        self.postMessage({ error: String(e?.stack ?? e) });
    }
};
