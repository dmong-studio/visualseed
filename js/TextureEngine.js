// js/TextureEngine.js
// Moteur de textures procédurales maison — zéro dépendance
// Pré-génère 30 textures SEAMLESS au démarrage et les met en cache comme ImageBitmap
// Toutes les fonctions de bruit utilisent un wrapping périodique pour un tiling parfait.
// Les canvas viennent de env.createCanvas (OffscreenCanvas dans un navigateur ou un Web
// Worker, celui fourni par VisualSeed.createCanvas sous Node) : rien ne passe par `document`.

import { env } from './engine/env.js';

export class TextureEngine {
    // Les 30 motifs, dans l'ordre de préparation : six familles, cinq variantes chacune
    static KEYS = ['paper', 'wood', 'marble', 'metal', 'organic', 'liquid'].flatMap(type =>
        [0, 1, 2, 3, 4].map(v => `${type}_${v}`)
    );

    constructor(width = 256, height = 256) {
        this.w = width;
        this.h = height;
        this.cache = {}; // clé: 'paper_0' → ImageBitmap
        this.ready = false;
    }

    // ─────────────────────────────────────────
    //  BOOT — appeler UNE SEULE FOIS au démarrage
    // ─────────────────────────────────────────
    async pregenerate() {
        for (const key of TextureEngine.KEYS) {
            const canvas = this._newCanvas();
            this._draw(key, canvas);
            // Sans createImageBitmap (Node), le motif est le canvas lui-même : createPattern l'accepte
            this.cache[key] =
                typeof createImageBitmap === 'function' ? await createImageBitmap(canvas) : canvas;
        }

        this.ready = true;
        console.log(
            `[TextureEngine] ${Object.keys(this.cache).length} textures seamless pré-générées.`
        );
    }

    // ─────────────────────────────────────────
    //  API PUBLIQUE — appelée depuis VisualSeed.draw()
    // ─────────────────────────────────────────
    getPattern(ctx, type = 'paper', variant = 0) {
        const key = `${type}_${Math.min(variant, 4)}`;
        const bitmap = this.cache[key] ?? this.cache[Object.keys(this.cache)[0]];
        return ctx.createPattern(bitmap, 'repeat');
    }

    /** Clé ('paper_0'…) d'une image du cache, ou null (rendu SVG : retrouver le motif posé). */
    keyOf(image) {
        return Object.keys(this.cache).find(key => this.cache[key] === image) ?? null;
    }

    /**
     * Pixels RGBA d'un motif (w × h × 4 octets), recalculés par sa recette sans aucun canvas :
     * les mêmes octets que ceux posés dans le canvas du motif. Sert au rendu SVG (motif PNG).
     */
    pixels(key) {
        if (!TextureEngine.KEYS.includes(key)) throw new RangeError(`Motif inconnu : ${key}`);
        let data = null;
        // Canvas minimal : _fill n'appelle que createImageData et putImageData
        const capture = {
            getContext: () => ({
                createImageData: (w, h) => ({
                    width: w,
                    height: h,
                    data: new Uint8ClampedArray(w * h * 4),
                }),
                putImageData: img => (data = img.data),
            }),
        };
        this._draw(key, capture);
        return data;
    }

    /** Dessine le motif `key` (« paper_0 »…) dans un canvas de w × h pixels. */
    _draw(key, canvas) {
        const [type, variant] = key.split('_');
        const recipe = {
            paper: this._paper,
            wood: this._wood,
            marble: this._marble,
            metal: this._metal,
            organic: this._organic,
            liquid: this._liquid,
        }[type];
        recipe.call(this, canvas, Number(variant));
    }

    // ─────────────────────────────────────────
    //  UTILITAIRES BRUIT PÉRIODIQUE (tileable)
    // ─────────────────────────────────────────

    _hash(x, y, seed) {
        const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.3) * 43758.5453;
        return n - Math.floor(n);
    }

    _smooth(t) {
        return t * t * (3 - 2 * t);
    }

    // Modulo positif
    _wrap(v, p) {
        return ((v % p) + p) % p;
    }

    // Value noise périodique — tile parfaitement avec période (px, py)
    _vnoise(x, y, seed, px, py) {
        const ix = Math.floor(x),
            iy = Math.floor(y);
        const fx = x - ix,
            fy = y - iy;
        const ux = this._smooth(fx),
            uy = this._smooth(fy);

        // Wrap des coordonnées grille pour le tiling
        const ix0 = this._wrap(ix, px),
            iy0 = this._wrap(iy, py);
        const ix1 = this._wrap(ix + 1, px),
            iy1 = this._wrap(iy + 1, py);

        const a = this._hash(ix0, iy0, seed);
        const b = this._hash(ix1, iy0, seed);
        const c = this._hash(ix0, iy1, seed);
        const d = this._hash(ix1, iy1, seed);
        return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
    }

    // fBm périodique — chaque octave double la fréquence ET la période
    _fbm(x, y, seed, octaves, px, py) {
        let val = 0,
            amp = 0.5,
            freq = 1,
            max = 0;
        for (let i = 0; i < octaves; i++) {
            val += this._vnoise(x * freq, y * freq, seed + i * 7, px * freq, py * freq) * amp;
            max += amp;
            amp *= 0.5;
            freq *= 2;
        }
        return val / max;
    }

    // Domain warping périodique
    _warp(x, y, seed, strength, px, py) {
        const wx = this._fbm(x + 0.0, y + 0.0, seed, 4, px, py);
        const wy = this._fbm(x + 5.2, y + 1.3, seed + 1, 4, px, py);
        return this._fbm(x + wx * strength, y + wy * strength, seed + 2, 4, px, py);
    }

    // ─────────────────────────────────────────
    //  UTILITAIRES CANVAS
    // ─────────────────────────────────────────

    _newCanvas() {
        return env.createCanvas(this.w, this.h);
    }

    // Itère sur chaque pixel — fn(nx, ny) → [r, g, b, a]
    // nx, ny sont normalisés [0, 1]
    _fill(canvas, fn) {
        const ctx = canvas.getContext('2d');
        const img = ctx.createImageData(this.w, this.h);
        const d = img.data;
        for (let py = 0; py < this.h; py++) {
            for (let px = 0; px < this.w; px++) {
                const i = (py * this.w + px) * 4;
                const [r, g, b, a] = fn(px / this.w, py / this.h);
                d[i] = Math.max(0, Math.min(255, Math.round(r)));
                d[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
                d[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
                d[i + 3] = Math.max(0, Math.min(255, Math.round(a)));
            }
        }
        ctx.putImageData(img, 0, 0);
    }

    // ─────────────────────────────────────────
    //  RECETTES DE TEXTURES (toutes seamless)
    // ─────────────────────────────────────────

    // PAPIER — grain fin + fibres horizontales légères
    _paper(canvas, v) {
        const seed = v * 17;
        // Fréquences entières → tiling parfait
        const grainF = 80,
            fiberFx = 6,
            fiberFy = 180;
        this._fill(canvas, (x, y) => {
            const grain = this._fbm(x * grainF, y * grainF, seed, 4, grainF, grainF);
            const fiber = this._fbm(x * fiberFx, y * fiberFy, seed + 1, 3, fiberFx, fiberFy) * 0.25;
            const t = grain * 0.75 + fiber;
            const base = 200 + t * 35;
            return [base, base - 4, base - 12, t * 80 + 15];
        });
    }

    // BOIS — grain horizontal ondulé (pas de centre → seamless)
    _wood(canvas, v) {
        const seed = v * 23;
        const rings = 6 + v * 2; // Fréquence du motif de cernes (entier)
        const grainF = 80;
        this._fill(canvas, (x, y) => {
            // Ondulation périodique au lieu de distance au centre
            const warp = this._fbm(x * 4, y * 4, seed, 4, 4, 4) * 0.4;
            const ring = Math.sin((y * rings + warp) * Math.PI * 2) * 0.5 + 0.5;
            const grain = this._fbm(x * grainF, y * 4, seed + 5, 3, grainF, 4) * 0.15;
            const t = ring * 0.8 + grain;
            return [110 + t * 90, 62 + t * 55, 28 + t * 22, t * 130 + 35];
        });
    }

    // MARBRE — veines sinusoïdales + turbulence fBm
    _marble(canvas, v) {
        const seed = v * 31;
        const freq = 2 + v; // Fréquence entière pour tiling
        const turbF = 4;
        this._fill(canvas, (x, y) => {
            const turb = this._fbm(x * turbF, y * turbF, seed, 6, turbF, turbF) * 5.0;
            const vein = Math.abs(Math.sin((x * freq + turb) * Math.PI));
            const t = Math.pow(vein, 0.5);
            const base = 195 + t * 55;
            return [base, base - 3, base + 4, t * 110 + 25];
        });
    }

    // MÉTAL — stries brossées + éclats de lumière
    _metal(canvas, v) {
        const seed = v * 41;
        const scratchF = 180,
            surfaceF = 8;
        this._fill(canvas, (x, y) => {
            const scratch = this._fbm(x * scratchF, y * 2, seed, 3, scratchF, 2) * 0.5;
            const surface =
                this._vnoise(x * surfaceF, y * surfaceF, seed + 2, surfaceF, surfaceF) * 0.3;
            const glint =
                Math.pow(Math.max(0, Math.sin((y * 45 + scratch * 0.2) * Math.PI * 2)), 10) * 0.6;
            const t = scratch * 0.5 + surface * 0.3 + glint;
            const base = 150 + t * 90;
            return [base, base + 2, base + 12, t * 110 + 20];
        });
    }

    // ORGANIQUE — cellules de Voronoi avec wrapping périodique
    _organic(canvas, v) {
        const seed = v * 53;
        const scale = 4 + v;
        this._fill(canvas, (x, y) => {
            const cx = x * scale,
                cy = y * scale;
            const ix = Math.floor(cx),
                iy = Math.floor(cy);
            let minDist = 9999;
            for (let dx = -1; dx <= 1; dx++) {
                for (let dy = -1; dy <= 1; dy++) {
                    // Wrap des coordonnées de cellule pour le tiling
                    const wx = this._wrap(ix + dx, scale);
                    const wy = this._wrap(iy + dy, scale);
                    const px = this._hash(wx, wy, seed);
                    const py = this._hash(wx, wy, seed + 99);
                    // Position réelle du point dans l'espace non-wrappé
                    const realX = ix + dx + px;
                    const realY = iy + dy + py;
                    const d = Math.hypot(cx - realX, cy - realY);
                    if (d < minDist) minDist = d;
                }
            }
            const t = Math.min(minDist * 2.2, 1);
            return [35 + t * 65, 75 + t * 45, 25 + t * 30, t * 130];
        });
    }

    // LIQUIDE — double domain warping périodique
    _liquid(canvas, v) {
        const seed = v * 67;
        const strength = 1.2 + v * 0.3;
        const baseF = 3;
        this._fill(canvas, (x, y) => {
            const t = this._warp(x * baseF, y * baseF, seed, strength, baseF, baseF);
            return [8 + t * 35, 45 + t * 90, 115 + t * 110, t * 150 + 20];
        });
    }
}
