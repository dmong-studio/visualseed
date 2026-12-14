// Propriétés du moteur v2 : déterminisme, indépendance des axes, plages,
// layoutTransform, composition des calques ; pointillés, longueur fixe, dégradé de calque,
// couleur du contour, lueur, grilles en quinconce et hexagonale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VisualSeed } from '../js/VisualSeed.js';
import { resolveChoice, createRng } from '../js/engine/rng.js';
import { parseColor, shadeColor, withOpacity } from '../js/engine/v2.js';
import { makeCanvas, hashLog, geometry } from './mock-canvas.mjs';

const offscreen = [];
VisualSeed.createCanvas = (w, h) => {
    const c = makeCanvas(w, h);
    offscreen.push(c);
    return c;
};

const V2 = { engineVersion: 2 };
const draw = (seed, options) => {
    const c = makeCanvas();
    VisualSeed.draw(c, seed, { ...V2, ...options });
    return c.log;
};
const COLOR_PROPS = ['fillStyle', 'strokeStyle'];

test('déterminisme : même graine + mêmes options → même trace', () => {
    const opts = {
        density: 12,
        layoutModes: { 'swarm-small': 50, random: 50 },
        styleProbabilities: { opacity: 50 },
    };
    assert.equal(hashLog(draw('s1', opts)), hashLog(draw('s1', opts)));
    assert.notEqual(hashLog(draw('s1', opts)), hashLog(draw('s2', opts)));
});

test('changer une couleur ne modifie que les couleurs', () => {
    const a = draw('s', { density: 10, accentColor: '#ff0000' });
    const b = draw('s', { density: 10, accentColor: '#00ff00' });
    assert.notEqual(hashLog(a), hashLog(b));
    assert.deepEqual(geometry(a, COLOR_PROPS), geometry(b, COLOR_PROPS));
});

test('forcer un style (ombre) ne redistribue pas le reste', () => {
    const a = draw('s', { density: 10 });
    const b = draw('s', { density: 10, styles: { shadow: true } });
    assert.deepEqual(geometry(a, ['shadow']), geometry(b, ['shadow']));
});

test('augmenter la densité ajoute des formes sans modifier les premières (disposition aléatoire)', () => {
    const base = {
        layoutModes: { random: 100 },
        styles: { fill: true, outline: false, opacity: false, shadow: false },
    };
    const a = geometry(draw('s', { ...base, density: 10 }));
    const b = geometry(draw('s', { ...base, density: 12 }));
    assert.ok(b.length > a.length);
    assert.deepEqual(b.slice(0, a.length), a);
});

test('plages {min,max,step} : valeurs bornées, discrètes et variées', () => {
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
        const v = resolveChoice({ min: 5, max: 10, step: 1 }, createRng(`r${i}`));
        assert.ok(Number.isInteger(v) && v >= 5 && v <= 10, `valeur ${v}`);
        seen.add(v);
    }
    assert.equal(seen.size, 6);
    const w = resolveChoice({ multiply: 1, screen: 0 }, createRng('x'));
    assert.equal(w, 'multiply');
});

test("layoutTransform : l'origine translate exactement la disposition", () => {
    const base = {
        density: 6,
        layoutModes: { phyllotaxy: 100 },
        shapes: { circles: { usage: 1 } },
        styles: { fill: true },
    };
    const arcs = log => log.filter(e => e.op === 'arc').map(e => e.args.slice(0, 2).map(Number));
    const centred = arcs(draw('s', base));
    const shifted = arcs(draw('s', { ...base, layoutTransform: { origin: { x: 0.2, y: 0.5 } } }));
    assert.equal(centred.length, shifted.length);
    centred.forEach(([x, y], i) => {
        assert.ok(Math.abs(shifted[i][0] - (x - 0.3 * 600)) < 1e-4);
        assert.ok(Math.abs(shifted[i][1] - y) < 1e-4);
    });
});

test('layoutTransform : ancre nommée et rotation', () => {
    const base = {
        density: 6,
        layoutModes: { phyllotaxy: 100 },
        shapes: { circles: { usage: 1 } },
        styles: { fill: true },
    };
    const first = log =>
        log
            .find(e => e.op === 'arc')
            .args.slice(0, 2)
            .map(Number);
    // L'index 0 de la phyllotaxie est au centre : il tombe donc exactement sur l'ancre
    const [x, y] = first(draw('s', { ...base, layoutTransform: { origin: 'corner' } }));
    assert.ok([0, 600].includes(Math.round(x)) && [0, 375].includes(Math.round(y)), `${x},${y}`);
    const rotated = draw('s', { ...base, layoutTransform: { rotation: 90 } });
    assert.notEqual(hashLog(rotated), hashLog(draw('s', base)));
});

test('palette nommée appliquée au fond', () => {
    const log = draw('s', { palette: 'aube', density: 1 });
    assert.equal(log.find(e => e.op === 'fillStyle=').args[0], VisualSeed.PALETTES.aube.background);
});

test('calques : composition hors écran avec opacité et mode de fusion du calque', () => {
    offscreen.length = 0;
    const main = makeCanvas();
    VisualSeed.drawLayers(main, 'seed', [
        { ...V2, id: 'fond', density: 4 },
        { ...V2, id: 'voile', density: 4, layerOpacity: 0.4, compositeOperation: 'multiply' },
    ]);
    assert.equal(offscreen.length, 2);
    const composites = main.log.filter(e => e.op === 'drawImage');
    assert.equal(composites.length, 2);
    assert.equal(composites[1].state.globalAlpha, 0.4);
    assert.equal(composites[1].state.globalCompositeOperation, 'multiply');
    // Le fond n'est peint que dans le calque de base
    assert.ok(offscreen[0].log.some(e => e.op === 'fillRect'));
    assert.ok(!offscreen[1].log.some(e => e.op === 'fillRect'));
});

test("calques : la graine dérive de l'id, ajouter un calque ne change pas les autres", () => {
    const fond = { ...V2, id: 'fond', density: 4 };
    const trame = { ...V2, id: 'trame', density: 4 };
    offscreen.length = 0;
    VisualSeed.drawLayers(makeCanvas(), 'seed', [fond, trame]);
    const before = hashLog(offscreen[1].log);
    offscreen.length = 0;
    VisualSeed.drawLayers(makeCanvas(), 'seed', [fond, { ...V2, id: 'voile', density: 4 }, trame]);
    assert.equal(hashLog(offscreen[2].log), before);
});

test('calques : présence probabiliste et opacité/fusion variables', () => {
    let drawn = 0;
    const blends = new Set();
    for (let i = 0; i < 100; i++) {
        const main = makeCanvas();
        VisualSeed.drawLayers(main, `s${i}`, [
            { ...V2, id: 'fond', density: 1 },
            {
                ...V2,
                id: 'x',
                density: 1,
                presence: 50,
                compositeOperation: { multiply: 1, screen: 1 },
                layerOpacity: { min: 0.2, max: 0.8 },
            },
        ]);
        const comps = main.log.filter(e => e.op === 'drawImage');
        if (comps.length === 2) {
            drawn++;
            blends.add(comps[1].state.globalCompositeOperation);
            assert.ok(comps[1].state.globalAlpha >= 0.2 && comps[1].state.globalAlpha <= 0.8);
        }
    }
    assert.ok(drawn > 30 && drawn < 70, `présent ${drawn}/100`);
    assert.deepEqual([...blends].sort(), ['multiply', 'screen']);
});

test('render() : sans engineVersion, le document est dessiné par le moteur courant', () => {
    const opts = { density: 5 };
    const absent = makeCanvas();
    VisualSeed.render(absent, 's', opts);
    const explicit = makeCanvas();
    VisualSeed.render(explicit, 's', { ...opts, engineVersion: VisualSeed.ENGINE_VERSION });
    assert.equal(hashLog(absent.log), hashLog(explicit.log));
    assert.ok(
        absent.log.some(e => e.op === 'drawImage'),
        'un calque seul passe par la composition'
    );
});

test('render() : une engineVersion inconnue est signalée et dessinée par le moteur courant', t => {
    const warn = t.mock.method(console, 'warn', () => {});
    const opts = { density: 5 };
    const unknown = makeCanvas();
    VisualSeed.render(unknown, 's', { ...opts, engineVersion: 1 });
    const current = makeCanvas();
    VisualSeed.render(current, 's', opts);
    assert.equal(hashLog(unknown.log), hashLog(current.log));
    assert.equal(warn.mock.callCount(), 1);
});

test('modes de rotation : straight (multiples de 90°), fixed (rotationAngles), none (0)', () => {
    const angles = mode =>
        draw('r', {
            density: 6,
            rotationMode: mode,
            rotationAngles: [30],
            shapes: { rectangles: { usage: 1 } },
        })
            .filter(e => e.op === 'rotate')
            .map(e => Number(e.args[0]));
    const straight = angles('straight');
    assert.ok(straight.length > 10);
    assert.ok(
        straight.every(a => Math.abs(a / (Math.PI / 2) - Math.round(a / (Math.PI / 2))) < 1e-6),
        straight.join()
    );
    assert.ok(angles('fixed').every(a => Math.abs(a - Math.PI / 6) < 1e-6));
    assert.ok(angles('none').every(a => a === 0));
    assert.deepEqual(VisualSeed.ROTATION_MODES, ['random', 'straight', 'fixed', 'none']);
});

// ---------------------------------------------------------------------------
// Pointillés, longueur fixe, dégradé, contour, lueur, grilles
// ---------------------------------------------------------------------------

const near = (a, b, eps = 1e-6) => Math.abs(Number(a) - Number(b)) < eps;
const ops = (log, op) => log.filter(e => e.op === op);
// Dessin des formes seulement (sans styles, sans fond)
const SHAPE_OPS = ['arc', 'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'rect'];
const shapeGeometry = log =>
    log.filter(e => SHAPE_OPS.includes(e.op)).map(e => `${e.op}(${e.args.join(',')})`);

test('couleurs : formats hexadécimal, rgb() et hsl() ; assombrir, éclaircir, opacité', () => {
    assert.deepEqual(parseColor('#7c6cff'), [124, 108, 255, 1]);
    assert.deepEqual(parseColor('#fff'), [255, 255, 255, 1]);
    assert.deepEqual(parseColor('#00000080'), [0, 0, 0, 128 / 255]);
    assert.deepEqual(parseColor('rgba(30, 22, 14, 0.15)'), [30, 22, 14, 0.15]);
    assert.deepEqual(parseColor('rgb(10 20 30 / 50%)'), [10, 20, 30, 0.5]);
    assert.deepEqual(parseColor('hsl(120, 100%, 50%)').map(Math.round), [0, 255, 0, 1]);
    for (const bad of ['rouge', '#12', 'hsl(10, 20, 30)', 'rgb(1, 2)', '', null])
        assert.equal(parseColor(bad), null, String(bad));
    assert.equal(shadeColor('#7c6cff', -1), 'rgba(0, 0, 0, 1)');
    assert.equal(shadeColor('#7c6cff', 1), 'rgba(255, 255, 255, 1)');
    assert.equal(shadeColor('#7c6cff', -0.5), 'rgba(62, 54, 128, 1)');
    assert.equal(shadeColor('#7c6cff', 0), '#7c6cff');
    assert.equal(shadeColor('rouge', -0.5), 'rouge', 'couleur non reconnue rendue telle quelle');
    assert.equal(withOpacity('#ff0000', 0.25), 'rgba(255, 0, 0, 0.25)');
});

test('lineDash et lineCap : motif en px de référence ; sans eux, aucune trace en plus', () => {
    const base = { density: 4, shapes: { lines: { usage: 1 } } };
    const plain = draw('s', base);
    assert.ok(!plain.some(e => e.op === 'setLineDash' || e.op === 'lineCap='));
    const big = makeCanvas(1200, 750); // unit = 2
    VisualSeed.draw(big, 's', { ...V2, ...base, lineDash: [8, 4], lineCap: 'round' });
    assert.equal(ops(big.log, 'setLineDash')[0].args[0], '16,8');
    assert.equal(ops(big.log, 'lineCap=')[0].args[0], 'round');
    // Une liste de nombres est le motif, pas un tirage ; les formes ne bougent pas
    const dashed = draw('s', { ...base, lineDash: [8, 4] });
    assert.equal(ops(dashed, 'setLineDash')[0].args[0], '8,4');
    assert.deepEqual(shapeGeometry(dashed), shapeGeometry(plain));
    // Une liste de motifs est un choix ; [] et [0, 0] donnent un trait plein
    const chosen = ops(
        draw('s', {
            ...base,
            lineDash: [
                [8, 4],
                [2, 6],
            ],
        }),
        'setLineDash'
    );
    assert.ok(['8,4', '2,6'].includes(chosen[0].args[0]));
    for (const solid of [[], [0, 0]])
        assert.ok(!draw('s', { ...base, lineDash: solid }).some(e => e.op === 'setLineDash'));
});

test('jitter : lignes de longueur fixe, rangées de points et grilles régulières', () => {
    const doc = (shape, extra) => ({
        density: 6,
        rotationMode: 'none',
        shapes: { [shape]: { usage: 1, sizeSmall: 0, sizeMedium: 100, sizeLarge: 0, ...extra } },
        sizeMultipliers: { medium: 0.5 },
    });
    // jitter: 1 (valeur par défaut) donne exactement le dessin d'avant
    for (const shape of ['lines', 'grids', 'rhythmicDots'])
        assert.equal(
            hashLog(draw('j', doc(shape, { jitter: 1 }))),
            hashLog(draw('j', doc(shape))),
            shape
        );
    const lengths = log => {
        const from = ops(log, 'moveTo');
        return ops(log, 'lineTo').map((e, i) => Number(e.args[0]) - Number(from[i].args[0]));
    };
    assert.ok(lengths(draw('j', doc('lines', { jitter: 0 }))).every(l => near(l, 50, 1e-4)));
    assert.ok(new Set(lengths(draw('j', doc('lines'))).map(l => l.toFixed(3))).size > 1);
    // rhythmicDots, jitter 0 : 10 points espacés de 20 × 0,5 = 10 px
    const dots = ops(draw('j', doc('rhythmicDots', { jitter: 0 })), 'arc').map(e =>
        Number(e.args[0])
    );
    assert.equal(dots.length, 30 * 10);
    assert.ok(dots.every((x, k) => near(x, (k % 10) * 10, 1e-4)));
    // grids, jitter 0 : côté de 80 × 0,5 = 40 px
    const first = ops(draw('j', doc('grids', { jitter: 0 })), 'lineTo').slice(0, 1)[0];
    assert.ok(near(first.args[1], 20, 1e-4), first.args.join());
});

test('layerGradient linéaire : haut → bas par défaut, arrêts en rôle ou couleur, avec opacité', () => {
    const log = draw('g', {
        density: 0,
        palette: 'nuit',
        layerGradient: {
            stops: [
                { at: 0, color: 'accent', opacity: 0 },
                { at: 1, color: '#ff0000', opacity: 0.5 },
            ],
        },
    });
    const [x0, y0, x1, y1] = ops(log, 'createLinearGradient')[0].args;
    assert.ok(
        near(x0, 300) && near(y0, 0) && near(x1, 300) && near(y1, 375),
        [x0, y0, x1, y1].join()
    );
    assert.deepEqual(
        ops(log, 'addColorStop').map(e => e.args),
        [
            ['0.000000', 'rgba(124, 108, 255, 0)'],
            ['1.000000', 'rgba(255, 0, 0, 0.5)'],
        ]
    );
    // Peint par-dessus le fond, avant les formes
    const fills = ops(log, 'fillRect');
    assert.equal(fills.length, 2);
    const at = log.findIndex(e => e.op === 'fillStyle=' && e.args[0] === 'gradient');
    assert.ok(at > log.indexOf(fills[0]) && at < log.indexOf(fills[1]));
    // angle 0 : de gauche à droite
    const h = ops(
        draw('g', { density: 0, layerGradient: { angle: 0, stops: [{ at: 0 }] } }),
        'createLinearGradient'
    )[0].args;
    assert.ok(near(h[0], 0) && near(h[1], 187.5) && near(h[2], 600) && near(h[3], 187.5), h.join());
});

test('layerGradient radial : centre "origin" sur l\'origine tirée de la disposition', () => {
    const doc = {
        density: 1,
        layoutModes: { random: 100 },
        layoutTransform: {
            origin: { x: { min: 0.2, max: 0.4 }, y: { min: 0.2, max: 0.4 } },
            scale: 0,
        },
        shapes: { discs: { usage: 1 } },
        layerGradient: {
            type: 'radial',
            center: 'origin',
            radius: 100,
            stops: [{ at: 0 }, { at: 1, opacity: 0 }],
        },
    };
    for (const seed of ['a', 'b', 'c']) {
        const big = makeCanvas(1200, 750); // unit = 2 : rayon de 200 px
        VisualSeed.draw(big, seed, { ...V2, ...doc });
        const [cx, cy, r0, cx1, cy1, r] = ops(big.log, 'createRadialGradient')[0].args.map(Number);
        const disc = ops(big.log, 'arc')[0].args.map(Number); // échelle 0 : toutes les formes à l'origine
        assert.ok(near(cx, disc[0]) && near(cy, disc[1]) && cx === cx1 && cy === cy1, `${seed}`);
        assert.ok(r0 === 0 && near(r, 200));
    }
    // centre { x, y } ; sans rayon : jusqu'au coin le plus éloigné
    const log = draw('g', {
        density: 0,
        layerGradient: { type: 'radial', center: { x: 0, y: 0 }, stops: [{ at: 0 }] },
    });
    const args = ops(log, 'createRadialGradient')[0].args.map(Number);
    assert.ok(
        near(args[0], 0) && near(args[1], 0) && near(args[5], Math.hypot(600, 375)),
        args.join()
    );
});

test('outlineColor et outlineShade : contour des formes pleines, dans une autre couleur', () => {
    const base = {
        density: 3,
        palette: 'nuit',
        shapes: { polygons: { usage: 1, accentUsage: 100, foregroundUsage: 0 } },
        styles: { fill: true, outline: true, shadow: false, opacity: false },
    };
    const plain = draw('o', base);
    assert.equal(ops(plain, 'strokeStyle=').length, 15, 'une affectation par forme, comme avant');
    const strokeColors = log =>
        ops(log, 'stroke').map(s => {
            const before = log.slice(0, log.indexOf(s)).filter(e => e.op === 'strokeStyle=');
            return before[before.length - 1].args[0];
        });
    assert.ok(strokeColors(plain).every(c => c === '#7c6cff'));
    assert.ok(
        strokeColors(draw('o', { ...base, outlineShade: -0.5 })).every(
            c => c === 'rgba(62, 54, 128, 1)'
        )
    );
    assert.ok(
        strokeColors(draw('o', { ...base, outlineColor: 'background' })).every(c => c === '#07070d')
    );
    assert.ok(
        strokeColors(draw('o', { ...base, outlineColor: '#ffffff', outlineShade: -1 })).every(
            c => c === 'rgba(0, 0, 0, 1)'
        )
    );
    // Le remplissage garde sa couleur ; les formes ne bougent pas
    const shaded = draw('o', { ...base, outlineShade: -0.5 });
    assert.ok(
        ops(shaded, 'fillStyle=')
            .slice(1)
            .every(e => e.args[0] === '#7c6cff')
    );
    assert.deepEqual(shapeGeometry(shaded), shapeGeometry(plain));
    // Une ligne n'a pas de contour : son trait garde la couleur de la forme
    const lines = {
        ...base,
        shapes: { lines: { usage: 1, accentUsage: 100, foregroundUsage: 0 } },
    };
    assert.equal(hashLog(draw('o', { ...lines, outlineShade: -0.5 })), hashLog(draw('o', lines)));
});

test('lueur : shadowOffset, shadowBlur et shadowColor (rôle ou "fill")', () => {
    const base = {
        density: 2,
        palette: 'nuit',
        shapes: { discs: { usage: 1, accentUsage: 100, foregroundUsage: 0 } },
        styles: { shadow: true },
    };
    const last = (log, prop) => ops(log, `${prop}=`).at(-1).args[0];
    const plain = draw('l', base);
    assert.deepEqual(
        ['shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY'].map(p => last(plain, p)),
        ['rgba(0,0,0,0.5)', '15.000000', '5.000000', '5.000000']
    );
    const glow = draw('l', { ...base, shadowColor: 'fill', shadowOffset: 0, shadowBlur: 8 });
    assert.deepEqual(
        ['shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY'].map(p => last(glow, p)),
        ['#7c6cff', '8.000000', '0.000000', '0.000000']
    );
    const xy = draw('l', { ...base, shadowColor: 'base', shadowOffset: { x: 2, y: -3 } });
    assert.deepEqual(
        ['shadowColor', 'shadowOffsetX', 'shadowOffsetY'].map(p => last(xy, p)),
        ['#2a2950', '2.000000', '-3.000000']
    );
});

test("outlineShadow: false : le contour d'une forme remplie ne projette pas d'ombre", () => {
    const base = {
        density: 4,
        palette: 'nuit',
        shapes: {
            circles: { usage: 1 },
            polygons: { usage: 1 },
            rectangles: { usage: 1 },
            blob: { usage: 1 },
        },
        styles: { fill: true, outline: true, shadow: true, opacity: false },
    };
    const shadowed = e =>
        (e.state.shadowBlur ?? 0) > 0 ||
        (e.state.shadowOffsetX ?? 0) !== 0 ||
        (e.state.shadowOffsetY ?? 0) !== 0;
    const plain = draw('s', base);
    assert.ok(ops(plain, 'stroke').length === 20 && ops(plain, 'stroke').every(shadowed));
    // Absente ou true : rien ne change
    assert.equal(hashLog(draw('s', { ...base, outlineShadow: true })), hashLog(plain));
    // false : remplissage ombré, contour sans ombre, mêmes formes, même couleur de contour
    const solid = draw('s', { ...base, outlineShadow: false, outlineShade: -0.4 });
    assert.ok(ops(solid, 'fill').length === 20 && ops(solid, 'fill').every(shadowed));
    assert.ok(ops(solid, 'stroke').length === 20 && !ops(solid, 'stroke').some(shadowed));
    assert.deepEqual(shapeGeometry(solid), shapeGeometry(plain));
    const shadedOnly = draw('s', { ...base, outlineShade: -0.4 });
    assert.deepEqual(
        ops(solid, 'stroke').map(e => e.state.strokeStyle),
        ops(shadedOnly, 'stroke').map(e => e.state.strokeStyle)
    );
    // L'ombre de chaque forme suivante reste active (état rétabli après le contour)
    assert.ok(ops(solid, 'fill').every(e => e.state.shadowBlur === 15));
    // Contour seul, sans remplissage : il garde son ombre ; les traits (lignes) aussi
    const ring = { ...base, styles: { fill: false, outline: true, shadow: true, opacity: false } };
    assert.equal(hashLog(draw('s', { ...ring, outlineShadow: false })), hashLog(draw('s', ring)));
    const lines = { ...base, shapes: { lines: { usage: 1 }, curves: { usage: 1 } } };
    assert.equal(hashLog(draw('s', { ...lines, outlineShadow: false })), hashLog(draw('s', lines)));
});

test('grilles en quinconce et hexagonale ; gridJitter fait flotter les nœuds', () => {
    assert.ok(['staggered-grid', 'hex-grid'].every(m => VisualSeed.LAYOUT_MODES.includes(m)));
    const nodes = (layout, extra = {}) =>
        ops(
            draw('h', {
                density: 4.8, // 24 formes : 6 colonnes × 4 rangées
                layoutModes: { [layout]: 100 },
                gridCols: 6,
                gridRows: 4,
                shapes: { discs: { usage: 1 } },
                ...extra,
            }),
            'arc'
        ).map(e => [Number(e.args[0]), Number(e.args[1])]);
    const stag = nodes('staggered-grid');
    assert.ok(
        near(stag[0][0], 25) && near(stag[6][0], 75) && near(stag[6][1], 93.75 * 1.5),
        stag[6].join()
    );
    // Hexagonale : chaque nœud à 100 px de ses voisins (même rangée et rangées voisines)
    const hex = nodes('hex-grid');
    const d = (a, b) => Math.hypot(hex[a][0] - hex[b][0], hex[a][1] - hex[b][1]);
    assert.ok([d(0, 1), d(1, 6), d(1, 7), d(7, 13), d(7, 14)].every(v => near(v, 100, 1e-4)));
    assert.ok(near((hex[0][1] + hex[18][1]) / 2, 187.5, 1e-4), 'rangées centrées');
    // gridJitter : nœuds déplacés d'au plus la moitié de la part de case indiquée
    const ortho = nodes('orthogonal-grid');
    const shaken = nodes('orthogonal-grid', { gridJitter: 0.4 });
    assert.ok(shaken.some((p, i) => !near(p[0], ortho[i][0])));
    assert.ok(
        shaken.every(
            (p, i) => Math.abs(p[0] - ortho[i][0]) <= 20 && Math.abs(p[1] - ortho[i][1]) <= 18.75
        )
    );
    assert.deepEqual(nodes('orthogonal-grid', { gridJitter: 0 }), ortho);
    // loose-grid : gridJitter remplace son 0,5 fixe, valeur par défaut inchangée
    const loose = { density: 4.8, layoutModes: { 'loose-grid': 100 }, gridCols: 6, gridRows: 4 };
    assert.equal(hashLog(draw('h', { ...loose, gridJitter: 0.5 })), hashLog(draw('h', loose)));
    assert.notEqual(hashLog(draw('h', { ...loose, gridJitter: 0 })), hashLog(draw('h', loose)));
});

test('les nouvelles options ne déplacent aucune forme', () => {
    const base = {
        density: 8,
        shapes: {
            lines: { usage: 1 },
            polygons: { usage: 1 },
            circles: { usage: 1 },
            curves: { usage: 1 },
        },
        styleProbabilities: { outline: 60, shadow: 40 },
    };
    const all = {
        ...base,
        lineDash: [6, 3],
        lineCap: 'round',
        outlineColor: 'foreground',
        outlineShade: -0.3,
        shadowColor: 'fill',
        shadowOffset: 0,
        shadowBlur: 6,
        layerGradient: {
            type: 'radial',
            stops: [
                { at: 0, color: 'accent' },
                { at: 1, opacity: 0 },
            ],
        },
    };
    assert.deepEqual(shapeGeometry(draw('n', all)), shapeGeometry(draw('n', base)));
});
