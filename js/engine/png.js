/**
 * engine/png.js — encodeur PNG (RGBA, 8 bits par canal) écrit en JavaScript.
 *
 * Sert au rendu SVG : les textures y sont des motifs PNG. Aucun canvas ni aucune API du
 * navigateur : l'encodage est synchrone partout (page, Web Worker, Node) et déterministe
 * (mêmes pixels, mêmes octets, d'un environnement à l'autre).
 *
 * Compression : filtre PNG choisi ligne par ligne (somme des écarts la plus faible), puis
 * deflate (RFC 1951) avec recherche de répétitions (LZ77, chaînes de hachage, report d'un
 * octet) et codes de Huffman calculés pour chaque bloc.
 */

// ---------------------------------------------------------------------------
// SOMMES DE CONTRÔLE
// ---------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

/** CRC-32 (PNG) des octets [start, end[. */
export function crc32(bytes, start = 0, end = bytes.length) {
    let c = 0xffffffff;
    for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

/** Adler-32 (zlib). */
function adler32(bytes) {
    let a = 1;
    let b = 0;
    for (let i = 0; i < bytes.length; ) {
        // 5552 octets au plus avant de réduire : les sommes restent sous 2^32
        const end = Math.min(i + 5552, bytes.length);
        for (; i < end; i++) {
            a += bytes[i];
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    return ((b << 16) | a) >>> 0;
}

// ---------------------------------------------------------------------------
// ÉCRITURE BIT À BIT (deflate écrit les bits de poids faible en premier)
// ---------------------------------------------------------------------------

class BitWriter {
    constructor(capacity) {
        this.buf = new Uint8Array(Math.max(1024, capacity));
        this.len = 0;
        this.acc = 0;
        this.bits = 0;
    }

    _byte(v) {
        if (this.len === this.buf.length) {
            const bigger = new Uint8Array(this.buf.length * 2);
            bigger.set(this.buf);
            this.buf = bigger;
        }
        this.buf[this.len++] = v;
    }

    /** Écrit les n bits de poids faible de value (n ≤ 16). */
    write(value, n) {
        this.acc |= value << this.bits;
        this.bits += n;
        while (this.bits >= 8) {
            this._byte(this.acc & 0xff);
            this.acc >>>= 8;
            this.bits -= 8;
        }
    }

    /** Complète l'octet en cours et rend les octets écrits. */
    finish() {
        if (this.bits > 0) this._byte(this.acc & 0xff);
        this.acc = 0;
        this.bits = 0;
        return this.buf.subarray(0, this.len);
    }
}

// ---------------------------------------------------------------------------
// CODES DE HUFFMAN
// ---------------------------------------------------------------------------

/**
 * Longueurs de code de Huffman pour des fréquences ; au plus `limit` bits. Si l'arbre est
 * trop profond, les fréquences sont aplaties et l'arbre refait (les symboles utilisés gardent
 * une fréquence non nulle). Départage par numéro de symbole : résultat déterministe.
 */
function codeLengths(freqs, limit) {
    let f = Array.from(freqs);
    for (;;) {
        const lengths = huffmanLengths(f);
        if (lengths.every(l => l <= limit)) return lengths;
        f = f.map(v => (v ? (v + 1) >> 1 : 0));
    }
}

function huffmanLengths(freqs) {
    const lengths = new Array(freqs.length).fill(0);
    const leaves = [];
    freqs.forEach((f, sym) => f > 0 && leaves.push({ f, sym, parent: null }));
    if (leaves.length === 1) {
        lengths[leaves[0].sym] = 1;
        return lengths;
    }
    leaves.sort((a, b) => a.f - b.f || a.sym - b.sym);
    // Deux files : feuilles triées, nœuds internes créés dans l'ordre croissant des poids
    const nodes = [];
    let li = 0;
    let ni = 0;
    const take = () =>
        ni >= nodes.length || (li < leaves.length && leaves[li].f <= nodes[ni].f)
            ? leaves[li++]
            : nodes[ni++];
    for (let k = 1; k < leaves.length; k++) {
        const a = take();
        const b = take();
        const node = { f: a.f + b.f, parent: null };
        a.parent = node;
        b.parent = node;
        nodes.push(node);
    }
    for (const leaf of leaves) {
        let depth = 0;
        for (let n = leaf; n.parent; n = n.parent) depth++;
        lengths[leaf.sym] = depth;
    }
    return lengths;
}

/** Codes canoniques (RFC 1951, 3.2.2), bits inversés pour l'écriture bit à bit. */
function canonicalCodes(lengths) {
    const maxLen = Math.max(0, ...lengths);
    const count = new Array(maxLen + 1).fill(0);
    for (const l of lengths) if (l) count[l]++;
    const next = new Array(maxLen + 2).fill(0);
    let code = 0;
    for (let bits = 1; bits <= maxLen; bits++) {
        code = (code + count[bits - 1]) << 1;
        next[bits] = code;
    }
    return lengths.map(l => {
        if (!l) return 0;
        let c = next[l]++;
        let r = 0;
        for (let i = 0; i < l; i++) {
            r = (r << 1) | (c & 1);
            c >>= 1;
        }
        return r;
    });
}

// ---------------------------------------------------------------------------
// DEFLATE
// ---------------------------------------------------------------------------

const LEN_BASE = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
    163, 195, 227, 258,
];
const LEN_EXTRA = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
    3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];
// Ordre d'écriture des longueurs du code des longueurs
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// Symbole de chaque longueur de répétition (3 à 258)
const LEN_SYMBOL = new Uint16Array(259);
for (let s = 0; s < LEN_BASE.length; s++) {
    const end = s + 1 < LEN_BASE.length ? LEN_BASE[s + 1] : 259;
    for (let l = LEN_BASE[s]; l < end; l++) LEN_SYMBOL[l] = s;
}
LEN_SYMBOL[258] = 28;

function distSymbol(d) {
    let s = DIST_BASE.length - 1;
    while (DIST_BASE[s] > d) s--;
    return s;
}

const WINDOW = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MAX_CHAIN = 96; // candidats examinés au plus par position
const NICE_MATCH = 128; // une répétition aussi longue arrête la recherche
const BLOCK_TOKENS = 1 << 15;

/**
 * Répétitions (LZ77) : jetons < 256 = octet littéral ; sinon (longueur << 16) | distance.
 * Report d'un octet : si la position suivante offre une répétition plus longue, l'octet
 * courant est écrit tel quel.
 */
function tokenize(data) {
    const n = data.length;
    const head = new Int32Array(1 << 15).fill(-1);
    const prev = new Int32Array(WINDOW);
    const tokens = [];
    const hashAt = i => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 0x7fff;
    const insert = i => {
        if (i + MIN_MATCH > n) return;
        const h = hashAt(i);
        prev[i & (WINDOW - 1)] = head[h];
        head[h] = i;
    };
    // Plus longue répétition en i parmi les positions déjà insérées : [longueur, distance]
    const longest = i => {
        if (i + MIN_MATCH > n) return [0, 0];
        const max = Math.min(MAX_MATCH, n - i);
        let best = 0;
        let dist = 0;
        let cand = head[hashAt(i)];
        for (let chain = MAX_CHAIN; cand >= 0 && i - cand <= WINDOW && chain > 0; chain--) {
            if (data[cand + best] === data[i + best]) {
                let l = 0;
                while (l < max && data[cand + l] === data[i + l]) l++;
                if (l > best) {
                    best = l;
                    dist = i - cand;
                    if (l >= NICE_MATCH || l === max) break;
                }
            }
            const p = prev[cand & (WINDOW - 1)];
            if (p >= cand) break;
            cand = p;
        }
        return best >= MIN_MATCH ? [best, dist] : [0, 0];
    };

    let i = 0;
    let pending = longest(0);
    while (i < n) {
        const [len, dist] = pending;
        if (len === 0) {
            tokens.push(data[i]);
            insert(i);
            i++;
            pending = longest(i);
            continue;
        }
        insert(i);
        const next = len < NICE_MATCH ? longest(i + 1) : [0, 0];
        if (next[0] > len) {
            tokens.push(data[i]);
            i++;
            pending = next;
            continue;
        }
        tokens.push((len << 16) | dist);
        for (let k = 1; k < len; k++) insert(i + k);
        i += len;
        pending = longest(i);
    }
    return tokens;
}

/** Longueurs de code (littéraux et distances) codées par répétitions : symboles 0-18. */
function runLengths(lengths) {
    const out = []; // [symbole, bits supplémentaires, valeur]
    for (let i = 0; i < lengths.length; ) {
        const v = lengths[i];
        let run = 1;
        while (i + run < lengths.length && lengths[i + run] === v) run++;
        i += run;
        if (v === 0) {
            while (run >= 11) {
                const r = Math.min(run, 138);
                out.push([18, 7, r - 11]);
                run -= r;
            }
            if (run >= 3) {
                out.push([17, 3, run - 3]);
                run = 0;
            }
        } else {
            out.push([v, 0, 0]);
            run--;
            while (run >= 3) {
                const r = Math.min(run, 6);
                out.push([16, 2, r - 3]);
                run -= r;
            }
        }
        for (; run > 0; run--) out.push([v, 0, 0]);
    }
    return out;
}

/** Au moins deux symboles utilisés par code (un arbre complet, que tout décodeur accepte). */
function ensureTwo(freqs) {
    let used = freqs.filter(f => f > 0).length;
    for (let s = 0; used < 2; s++)
        if (!freqs[s]) {
            freqs[s] = 1;
            used++;
        }
}

function writeBlock(w, tokens, final) {
    const litFreq = new Array(286).fill(0);
    const distFreq = new Array(30).fill(0);
    for (const t of tokens) {
        if (t < 256) litFreq[t]++;
        else {
            litFreq[257 + LEN_SYMBOL[t >>> 16]]++;
            distFreq[distSymbol(t & 0xffff)]++;
        }
    }
    litFreq[256] = 1;
    ensureTwo(litFreq);
    ensureTwo(distFreq);
    const litLen = codeLengths(litFreq, 15);
    const distLen = codeLengths(distFreq, 15);
    const litCode = canonicalCodes(litLen);
    const distCode = canonicalCodes(distLen);

    let hlit = 286;
    while (hlit > 257 && !litLen[hlit - 1]) hlit--;
    let hdist = 30;
    while (hdist > 1 && !distLen[hdist - 1]) hdist--;
    const runs = runLengths([...litLen.slice(0, hlit), ...distLen.slice(0, hdist)]);
    const clFreq = new Array(19).fill(0);
    for (const [s] of runs) clFreq[s]++;
    ensureTwo(clFreq);
    const clLen = codeLengths(clFreq, 7);
    const clCode = canonicalCodes(clLen);
    let hclen = 19;
    while (hclen > 4 && !clLen[CL_ORDER[hclen - 1]]) hclen--;

    w.write(final ? 1 : 0, 1);
    w.write(2, 2); // codes de Huffman propres au bloc
    w.write(hlit - 257, 5);
    w.write(hdist - 1, 5);
    w.write(hclen - 4, 4);
    for (let k = 0; k < hclen; k++) w.write(clLen[CL_ORDER[k]], 3);
    for (const [s, bits, value] of runs) {
        w.write(clCode[s], clLen[s]);
        if (bits) w.write(value, bits);
    }
    for (const t of tokens) {
        if (t < 256) {
            w.write(litCode[t], litLen[t]);
            continue;
        }
        const len = t >>> 16;
        const dist = t & 0xffff;
        const ls = LEN_SYMBOL[len];
        w.write(litCode[257 + ls], litLen[257 + ls]);
        if (LEN_EXTRA[ls]) w.write(len - LEN_BASE[ls], LEN_EXTRA[ls]);
        const ds = distSymbol(dist);
        w.write(distCode[ds], distLen[ds]);
        if (DIST_EXTRA[ds]) w.write(dist - DIST_BASE[ds], DIST_EXTRA[ds]);
    }
    w.write(litCode[256], litLen[256]);
}

/** Données compressées au format zlib (RFC 1950) : en-tête, blocs deflate, Adler-32. */
export function zlibCompress(data) {
    const w = new BitWriter(data.length >> 1);
    w.write(0x78, 8);
    w.write(0x9c, 8);
    const tokens = tokenize(data);
    if (tokens.length === 0) writeBlock(w, [], true);
    for (let k = 0; k < tokens.length; k += BLOCK_TOKENS)
        writeBlock(w, tokens.slice(k, k + BLOCK_TOKENS), k + BLOCK_TOKENS >= tokens.length);
    const body = w.finish();
    const out = new Uint8Array(body.length + 4);
    out.set(body);
    const a = adler32(data);
    out.set([a >>> 24, (a >>> 16) & 0xff, (a >>> 8) & 0xff, a & 0xff], body.length);
    return out;
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/**
 * Lignes filtrées : chaque ligne commence par le numéro de son filtre (0 aucun, 1 Sub, 2 Up,
 * 3 Average, 4 Paeth), celui dont la somme des écarts signés est la plus faible.
 */
function filterRows(rgba, width, height) {
    const stride = width * 4;
    const out = new Uint8Array((stride + 1) * height);
    const candidate = new Uint8Array(stride);
    const best = new Uint8Array(stride);
    for (let y = 0; y < height; y++) {
        const row = y * stride;
        const up = row - stride;
        let bestFilter = 0;
        let bestScore = Infinity;
        for (let f = 0; f <= 4; f++) {
            let score = 0;
            for (let x = 0; x < stride; x++) {
                const v = rgba[row + x];
                const a = x >= 4 ? rgba[row + x - 4] : 0;
                const b = y > 0 ? rgba[up + x] : 0;
                const c = x >= 4 && y > 0 ? rgba[up + x - 4] : 0;
                let p = 0;
                if (f === 1) p = a;
                else if (f === 2) p = b;
                else if (f === 3) p = (a + b) >> 1;
                else if (f === 4) p = paeth(a, b, c);
                const d = (v - p) & 0xff;
                candidate[x] = d;
                score += d < 128 ? d : 256 - d;
            }
            if (score < bestScore) {
                bestScore = score;
                bestFilter = f;
                best.set(candidate);
            }
        }
        out[y * (stride + 1)] = bestFilter;
        out.set(best, y * (stride + 1) + 1);
    }
    return out;
}

function chunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const n = data.length;
    out.set([n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff], 0);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    const c = crc32(out, 4, 8 + n);
    out.set([c >>> 24, (c >>> 16) & 0xff, (c >>> 8) & 0xff, c & 0xff], 8 + n);
    return out;
}

/** Fichier PNG (octets) d'une image RGBA de width × height pixels (non prémultipliés). */
export function encodePNG(rgba, width, height) {
    if (rgba.length !== width * height * 4)
        throw new RangeError(`PNG : ${rgba.length} octets pour ${width}×${height} pixels`);
    const ihdr = new Uint8Array(13);
    ihdr.set([width >>> 24, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff], 0);
    ihdr.set([height >>> 24, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff], 4);
    ihdr.set([8, 6, 0, 0, 0], 8); // 8 bits, RGBA, deflate, filtres standard, non entrelacé
    const parts = [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlibCompress(filterRows(rgba, width, height))),
        chunk('IEND', new Uint8Array(0)),
    ];
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Octets → base64. */
export function base64(bytes) {
    const out = [];
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out.push(B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63]);
    }
    const rest = bytes.length - i;
    if (rest === 1) {
        const v = bytes[i] << 16;
        out.push(`${B64[v >> 18]}${B64[(v >> 12) & 63]}==`);
    } else if (rest === 2) {
        const v = (bytes[i] << 16) | (bytes[i + 1] << 8);
        out.push(`${B64[v >> 18]}${B64[(v >> 12) & 63]}${B64[(v >> 6) & 63]}=`);
    }
    return out.join('');
}

/** Adresse data: d'une image PNG RGBA. */
export function pngDataURI(rgba, width, height) {
    return `data:image/png;base64,${base64(encodePNG(rgba, width, height))}`;
}
