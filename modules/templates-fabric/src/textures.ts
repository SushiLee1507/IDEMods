import { deflateSync } from 'node:zlib';

/**
 * Texturas de muestra dibujadas por IDEMods. Son originales (no se copia nada de
 * Minecraft) y su color depende del ID, así que cada elemento sale distinto.
 */

type Color = [number, number, number];

class Canvas {
    readonly data: Uint8Array;

    constructor(readonly width: number, readonly height: number) {
        this.data = new Uint8Array(width * height * 4);
    }

    set(x: number, y: number, [r, g, b]: Color, light = 1): void {
        const at = (y * this.width + x) * 4;
        [r, g, b].forEach((c, i) => { this.data[at + i] = Math.max(0, Math.min(255, Math.round(c * light))); });
        this.data[at + 3] = 255;
    }

    toPng(): Uint8Array {
        const rows = Buffer.alloc((this.width * 4 + 1) * this.height);
        for (let y = 0; y < this.height; y++) {
            rows.set(this.data.subarray(y * this.width * 4, (y + 1) * this.width * 4), y * (this.width * 4 + 1) + 1);
        }
        const header = Buffer.alloc(13);
        header.writeUInt32BE(this.width, 0);
        header.writeUInt32BE(this.height, 4);
        header.set([8, 6, 0, 0, 0], 8);
        return Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))
        ]);
    }
}

function chunk(type: string, data: Buffer): Buffer {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
}

function crc32(data: Buffer): number {
    let crc = 0xffffffff;
    for (const byte of data) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/** Números pseudoaleatorios repetibles: el mismo ID da siempre la misma textura. */
function random(seed: string): () => number {
    let state = 2166136261;
    for (const char of seed) {
        state = Math.imul(state ^ char.charCodeAt(0), 16777619);
    }
    return () => {
        state = Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9 | 0;
        return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32;
    };
}

function colorFor(next: () => number): Color {
    const hue = next() * 6;
    const channel = (shift: number): number => {
        const k = (hue + shift) % 6;
        return 235 - 150 * Math.max(0, Math.min(1, Math.min(k, 4 - k)));
    };
    return [channel(5), channel(3), channel(1)];
}

export function blockTexture(id: string, withSymbol: boolean): Uint8Array {
    const next = random(id);
    const color = colorFor(next);
    const canvas = new Canvas(16, 16);
    for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
            const edge = x === 0 || y === 0 ? 1.15 : x === 15 || y === 15 ? 0.6 : 0.85;
            canvas.set(x, y, color, edge + next() * 0.14 - 0.07);
        }
    }
    if (withSymbol) {
        // Un botón claro en el centro: invita a hacer clic derecho.
        for (let y = 4; y < 12; y++) {
            for (let x = 4; x < 12; x++) {
                const distance = Math.hypot(x - 7.5, y - 7.5);
                if (distance < 4.2) {
                    canvas.set(x, y, [255, 246, 200], distance > 3 ? 0.55 : 1);
                }
            }
        }
    }
    return canvas.toPng();
}

/** Sigue el despiece del modelo de la entidad: cabeza (0,0), cuerpo (0,16) y patas (40,16). */
export function entityTexture(id: string): Uint8Array {
    const next = random(id);
    const color = colorFor(next);
    const canvas = new Canvas(64, 64);
    const fill = (x0: number, y0: number, w: number, h: number, light: number): void => {
        for (let y = y0; y < y0 + h; y++) {
            for (let x = x0; x < x0 + w; x++) {
                canvas.set(x, y, color, light + next() * 0.12 - 0.06);
            }
        }
    };
    fill(0, 0, 32, 16, 1.05);
    fill(0, 16, 36, 16, 0.9);
    fill(40, 16, 12, 9, 0.7);
    // Cara: la parte frontal de la cabeza empieza en (8, 8).
    for (const eye of [9, 13]) {
        for (let y = 10; y < 12; y++) {
            canvas.set(eye, y, [255, 255, 255]);
            canvas.set(eye + 1, y, [30, 30, 40]);
        }
    }
    for (let x = 10; x < 14; x++) {
        canvas.set(x, 14, color, 0.5);
    }
    return canvas.toPng();
}

export function spawnEggTexture(id: string): Uint8Array {
    const next = random(id);
    const color = colorFor(next);
    const canvas = new Canvas(16, 16);
    for (let y = 1; y < 15; y++) {
        for (let x = 2; x < 14; x++) {
            const width = y < 8 ? 3.2 + (y - 1) * 0.32 : 5.4;
            const distance = Math.hypot((x - 7.5) / width, (y - 8.5) / 6.6);
            if (distance <= 1) {
                canvas.set(x, y, color, distance > 0.82 ? 0.55 : next() < 0.18 ? 0.7 : 1.05 - distance * 0.15);
            }
        }
    }
    return canvas.toPng();
}

/** Los dos colores del huevo en versiones antiguas, donde Minecraft lo dibuja solo. */
export function eggColors(id: string): [string, string] {
    const color = colorFor(random(id));
    const hex = (light: number): string => `0x${color.map(c => Math.round(c * light).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    return [hex(1), hex(0.6)];
}

export type ItemShape = 'gem' | 'food' | 'sword' | 'wand';

/** `1` a `3`: color propio, de claro a oscuro. `m`: madera. `s`: metal. `y`: brillo. */
const SHAPES: Record<ItemShape, string[]> = {
    gem: ['', '', '', '     333333', '    3111123', '   311y11223', '   311112223', '   311112223', '    3111223', '     31123', '      313', '       3'],
    food: ['', '        mm', '       mm', '       m', '    333m333', '   311313223', '  31yy1112223', '  31y11112223', '  3111111223', '  3111112223', '   31111223', '   31112223', '    333333'],
    sword: ['', '            333', '           31y3', '          31y23', '         31y23', '        31y23', '       31y23', '   33 31y23', '   323y123', '    323y3', '     3233', '    mm3223', '   mm  333', '  mm', '  m'],
    wand: ['', '         333', '        31123', '       31yy123', '       31y1123', '       3111223', '        31223', '        m333', '       mm', '      mm', '     mm', '    mm', '   mm', '  mm', '  m']
};

export function itemTexture(id: string, shape: ItemShape): Uint8Array {
    const color = colorFor(random(id));
    const canvas = new Canvas(16, 16);
    SHAPES[shape].forEach((row, y) => [...row].forEach((pixel, x) => {
        if (pixel === 'm') {
            canvas.set(x, y, [122, 82, 44], (x + y) % 2 ? 1 : 0.8);
        } else if (pixel === 'y') {
            canvas.set(x, y, [255, 255, 255], 0.97);
        } else if (pixel !== ' ') {
            canvas.set(x, y, color, { 1: 1.08, 2: 0.78, 3: 0.45 }[pixel]);
        }
    }));
    return canvas.toPng();
}

/** Roca gris con vetas del color del mineral. */
export function oreTexture(id: string): Uint8Array {
    const next = random(id);
    const color = colorFor(next);
    const canvas = new Canvas(16, 16);
    for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
            canvas.set(x, y, [126, 126, 128], 0.88 + next() * 0.24);
        }
    }
    for (const [x, y] of [[2, 3], [9, 2], [6, 7], [12, 7], [3, 11], [10, 12]]) {
        for (const [dx, dy, light] of [[0, 0, 1.15], [1, 0, 1], [0, 1, 0.95], [1, 1, 0.7], [2, 1, 0.55], [-1, 0, 0.6]]) {
            canvas.set(x + dx, y + dy, color, light);
        }
    }
    return canvas.toPng();
}
