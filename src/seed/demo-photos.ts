import { crc32, deflateSync } from "node:zlib";

/**
 * Pictures for the demo world, drawn here, pixel by pixel, so that they have no author and no licence: flat schematic
 * drawings (a unit with a fan, a pressure gauge, a name plate, pipes, a coil), no people, no text, no photographs. They are
 * stored through the normal photo upload, so the app handles them exactly like a technician's photo. Deterministic: the same
 * kind and seed give the same bytes.
 */
export type DemoPhotoKind = "unit" | "gauge" | "nameplate" | "pipes" | "coil";
export const DEMO_PHOTO_KINDS: readonly DemoPhotoKind[] = ["unit", "gauge", "nameplate", "pipes", "coil"];

const WIDTH = 640;
const HEIGHT = 480;
type Color = readonly [number, number, number];

class Canvas {
  readonly data = new Uint8Array(WIDTH * HEIGHT * 3);

  fill(color: Color) {
    for (let i = 0; i < this.data.length; i += 3) this.data.set(color, i);
  }

  /** A vertical gradient between two colours. */
  gradient(top: Color, bottom: Color) {
    for (let y = 0; y < HEIGHT; y++) {
      const t = y / (HEIGHT - 1);
      const color: Color = [
        Math.round(top[0] + (bottom[0] - top[0]) * t),
        Math.round(top[1] + (bottom[1] - top[1]) * t),
        Math.round(top[2] + (bottom[2] - top[2]) * t),
      ];
      for (let x = 0; x < WIDTH; x++) this.data.set(color, (y * WIDTH + x) * 3);
    }
  }

  pixel(x: number, y: number, color: Color) {
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
    this.data.set(color, (y * WIDTH + x) * 3);
  }

  rect(x: number, y: number, w: number, h: number, color: Color) {
    for (let j = Math.max(0, y); j < Math.min(HEIGHT, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(WIDTH, x + w); i++) this.pixel(i, j, color);
    }
  }

  circle(cx: number, cy: number, r: number, color: Color) {
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r) this.pixel(cx + i, cy + j, color);
    }
  }

  ring(cx: number, cy: number, r: number, thickness: number, color: Color) {
    const inner = (r - thickness) * (r - thickness);
    for (let j = -r; j <= r; j++) {
      for (let i = -r; i <= r; i++) {
        const d = i * i + j * j;
        if (d <= r * r && d >= inner) this.pixel(cx + i, cy + j, color);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, thickness: number, color: Color) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    const half = Math.floor(thickness / 2);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + ((x1 - x0) * s) / steps);
      const y = Math.round(y0 + ((y1 - y0) * s) / steps);
      this.rect(x - half, y - half, thickness, thickness, color);
    }
  }
}

/** A small deterministic generator (mulberry32): the pictures vary with the seed and never change for the same seed. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mix = (a: Color, b: Color, t: number): Color => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

function draw(kind: DemoPhotoKind, seed: number): Canvas {
  const rnd = random(seed * 7919 + kind.length);
  const canvas = new Canvas();
  const tints: Color[] = [
    [196, 214, 226],
    [214, 222, 202],
    [226, 214, 196],
    [208, 208, 226],
  ];
  const wall = tints[Math.floor(rnd() * tints.length)]!;
  canvas.gradient(mix(wall, [255, 255, 255], 0.5), mix(wall, [90, 100, 110], 0.35));
  canvas.rect(0, 400, WIDTH, 80, mix(wall, [60, 66, 74], 0.55)); // the floor

  const metal: Color = [168, 176, 186];
  const dark: Color = [54, 62, 72];
  const accent: Color = rnd() > 0.5 ? [38, 120, 190] : [40, 150, 120];

  if (kind === "unit") {
    // An outdoor unit: a box with a grille, a big fan and a service panel.
    canvas.rect(120, 90, 400, 310, metal);
    canvas.rect(120, 90, 400, 14, mix(metal, [255, 255, 255], 0.5));
    for (let y = 120; y < 380; y += 14) canvas.line(140, y, 380, y, 3, mix(metal, dark, 0.35));
    canvas.circle(450, 210, 62, dark);
    canvas.ring(450, 210, 62, 6, mix(metal, [255, 255, 255], 0.3));
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2 + rnd();
      canvas.line(450, 210, Math.round(450 + 54 * Math.cos(a)), Math.round(210 + 54 * Math.sin(a)), 12, accent);
    }
    canvas.circle(450, 210, 9, metal);
    canvas.rect(420, 310, 80, 60, mix(metal, dark, 0.2));
    canvas.circle(436, 326, 5, accent);
  } else if (kind === "gauge") {
    // A pressure gauge: a dial with ticks and a needle.
    canvas.rect(300, 340, 40, 70, metal);
    canvas.circle(320, 240, 150, mix(metal, dark, 0.3));
    canvas.circle(320, 240, 134, [245, 246, 240]);
    for (let k = 0; k <= 20; k++) {
      const a = Math.PI * 0.75 + (k / 20) * Math.PI * 1.5;
      const long = k % 5 === 0;
      const r1 = long ? 96 : 108;
      canvas.line(
        Math.round(320 + r1 * Math.cos(a)),
        Math.round(240 + r1 * Math.sin(a)),
        Math.round(320 + 122 * Math.cos(a)),
        Math.round(240 + 122 * Math.sin(a)),
        long ? 6 : 3,
        dark,
      );
    }
    const needle = Math.PI * 0.75 + (0.25 + rnd() * 0.5) * Math.PI * 1.5;
    canvas.line(
      320,
      240,
      Math.round(320 + 100 * Math.cos(needle)),
      Math.round(240 + 100 * Math.sin(needle)),
      7,
      [200, 50, 45],
    );
    canvas.circle(320, 240, 14, dark);
  } else if (kind === "nameplate") {
    // A name plate with lines that stand for the text, and four screws.
    canvas.rect(110, 130, 420, 220, mix(metal, [255, 255, 255], 0.25));
    canvas.rect(122, 142, 396, 196, mix(metal, [255, 255, 255], 0.55));
    for (const [sx, sy] of [
      [126, 146],
      [506, 146],
      [126, 322],
      [506, 322],
    ] as const) {
      canvas.circle(sx + 6, sy + 6, 7, mix(metal, dark, 0.4));
    }
    canvas.rect(150, 168, 220, 16, dark);
    for (let k = 0; k < 6; k++) {
      const w = 120 + Math.floor(rnd() * 200);
      canvas.rect(150, 208 + k * 22, w, 9, mix(dark, metal, 0.35));
      canvas.rect(150 + 260, 208 + k * 22, 80, 9, mix(dark, metal, 0.5));
    }
  } else if (kind === "pipes") {
    // Copper and insulated pipes with a valve.
    const copper: Color = [196, 120, 70];
    const insulation: Color = [60, 64, 72];
    canvas.line(60, 150, 400, 150, 22, insulation);
    canvas.line(400, 150, 400, 330, 22, insulation);
    canvas.line(400, 330, 590, 330, 22, insulation);
    canvas.line(60, 220, 330, 220, 12, copper);
    canvas.line(330, 220, 330, 400, 12, copper);
    canvas.rect(310, 300, 40, 34, accent);
    canvas.circle(330, 288, 16, mix(accent, dark, 0.3));
    canvas.rect(386, 262, 28, 22, metal);
  } else {
    // A coil: rows of fins in a frame.
    canvas.rect(90, 100, 460, 300, dark);
    canvas.rect(100, 110, 440, 280, mix(metal, [255, 255, 255], 0.3));
    for (let x = 108; x < 534; x += 9) canvas.line(x, 114, x, 386, 3, mix(metal, dark, 0.45 + rnd() * 0.15));
    for (let y = 150; y < 380; y += 56) canvas.line(100, y, 540, y, 9, [196, 120, 70]);
  }
  return canvas;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A 640 x 480 PNG of the given kind. The same (kind, seed) always returns the same bytes. */
export function renderDemoPhoto(kind: DemoPhotoKind, seed = 1): Uint8Array {
  const canvas = draw(kind, seed);
  const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    const row = y * (WIDTH * 3 + 1);
    raw[row] = 0; // filter: none
    raw.set(canvas.data.subarray(y * WIDTH * 3, (y + 1) * WIDTH * 3), row + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", deflateSync(raw, { level: 9 })),
      pngChunk("IEND", new Uint8Array()),
    ]),
  );
}
