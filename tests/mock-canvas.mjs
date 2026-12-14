// Faux canvas 2D pour Node : enregistre chaque appel de dessin et chaque affectation
// de propriété, et modélise la pile save/restore. Aucun pixel n'est dessiné ; seuls les
// pixels posés par putImageData (textures) sont conservés, et enregistrés par leur empreinte.
import { createHash } from 'node:crypto';

const sha1 = data => createHash('sha1').update(data).digest('hex').slice(0, 12);
const fmt = v => {
    if (typeof v === 'number') return v.toFixed(6);
    if (v && v.__mockCanvas) return 'canvas';
    if (v && v.data instanceof Uint8ClampedArray) return `imagedata:${sha1(v.data)}`;
    return String(v);
};
let nextId = 1;

export function makeCanvas(width = 600, height = 375) {
    const log = [];
    const stack = [];
    let state = { globalAlpha: 1, globalCompositeOperation: 'source-over' };
    const ctx = new Proxy(
        {},
        {
            get(_, k) {
                if (k === 'save') return () => stack.push({ ...state });
                if (k === 'restore')
                    return () => {
                        state = stack.pop() ?? state;
                    };
                if (k in state) return state[k];
                const record = (op, args) =>
                    log.push({ op, args: args.map(fmt), state: { ...state } });
                // Dégradés : un objet dont les arrêts sont enregistrés à la suite
                if (k === 'createLinearGradient' || k === 'createRadialGradient')
                    return (...args) => {
                        record(String(k), args);
                        return {
                            addColorStop: (...a) => record('addColorStop', a),
                            toString: () => 'gradient',
                        };
                    };
                // Textures : pixels à remplir, motif répété
                if (k === 'createImageData')
                    return (w, h) => ({
                        width: w,
                        height: h,
                        data: new Uint8ClampedArray(w * h * 4),
                    });
                if (k === 'createPattern')
                    return (...args) => {
                        record('createPattern', args);
                        return { toString: () => 'pattern' };
                    };
                return (...args) => record(String(k), args);
            },
            set(_, k, v) {
                state[k] = v;
                log.push({ op: `${String(k)}=`, args: [fmt(v)] });
                return true;
            },
        }
    );
    return { __mockCanvas: nextId++, width, height, log, getContext: () => ctx };
}

export const hashLog = log => sha1(log.map(e => `${e.op}(${e.args.join(',')})`).join('\n'));

/** Entrées de dessin uniquement (sans les affectations de style). */
export const geometry = (log, ignore = []) =>
    log
        .filter(e => !e.op.endsWith('=') || !ignore.some(p => e.op.startsWith(p)))
        .map(e => `${e.op}(${e.args.join(',')})`);
