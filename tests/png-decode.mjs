// Lecture de PNG pour les tests (Node) : RGBA 8 bits non entrelacé, filtres 0 à 4, décompression
// par zlib de Node (qui vérifie la somme Adler-32). Vérifie aussi le CRC de chaque bloc.
import { inflateSync, crc32 } from 'node:zlib';

/** Octets d'un fichier PNG → { width, height, data (RGBA), chunks (types, dans l'ordre) }. */
export function decodePNG(bytes) {
    const buf = Buffer.from(bytes);
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!signature.every((v, i) => buf[i] === v)) throw new Error('signature PNG absente');
    let pos = 8;
    let width;
    let height;
    const idat = [];
    const chunks = [];
    while (pos < buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        const data = buf.subarray(pos + 8, pos + 8 + len);
        if (crc32(buf.subarray(pos + 4, pos + 8 + len)) !== buf.readUInt32BE(pos + 8 + len))
            throw new Error(`CRC faux dans le bloc ${type}`);
        chunks.push(type);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0)
                throw new Error('PNG attendu : RGBA 8 bits non entrelacé');
        } else if (type === 'IDAT') idat.push(data);
        pos += 12 + len;
    }
    const raw = inflateSync(Buffer.concat(idat));
    const stride = width * 4;
    if (raw.length !== (stride + 1) * height) throw new Error('taille des lignes inattendue');
    const out = new Uint8Array(stride * height);
    for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)];
        if (f > 4) throw new Error(`filtre inconnu : ${f}`);
        for (let x = 0; x < stride; x++) {
            const a = x >= 4 ? out[y * stride + x - 4] : 0;
            const b = y > 0 ? out[(y - 1) * stride + x] : 0;
            const c = x >= 4 && y > 0 ? out[(y - 1) * stride + x - 4] : 0;
            let p = 0;
            if (f === 1) p = a;
            else if (f === 2) p = b;
            else if (f === 3) p = (a + b) >> 1;
            else if (f === 4) {
                const q = a + b - c;
                const pa = Math.abs(q - a);
                const pb = Math.abs(q - b);
                const pc = Math.abs(q - c);
                p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
            out[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + p) & 0xff;
        }
    }
    return { width, height, data: out, chunks };
}

/** Adresse data:image/png;base64 → octets. */
export const dataURIBytes = uri => {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(uri);
    if (!m) throw new Error(`adresse data: inattendue : ${uri.slice(0, 40)}`);
    return Buffer.from(m[1], 'base64');
};
