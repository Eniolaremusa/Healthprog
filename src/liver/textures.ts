/*
 * Procedural texture layers for the liver. Pure functions that return pixel data (no DOM),
 * so they run in a Web Worker (textures.worker.ts) off the main thread. Every texture lives
 * in the 512×512 space of the liver base image.
 *
 * The alpha channel of each texture encodes *when* a pixel appears, not just how strongly:
 * early features have high alpha, later ones low. A per-frame threshold filter then reveals
 * them progressively, so patches spread, septa emerge one segment at a time and nodules
 * rise one by one, instead of the whole layer fading in at once.
 */

export const SIZE = 512;

/* ---------- Noise ---------- */

function hash(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function valueNoise(x: number, y: number, seed: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  const a = hash(ix, iy, seed);
  const b = hash(ix + 1, iy, seed);
  const c = hash(ix, iy + 1, seed);
  const d = hash(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(x: number, y: number, seed: number, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(x, y, seed + o * 31);
    norm += amp;
    x *= 2.03;
    y *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

/** fbm clusters around 0.5; stretch it so thresholds sweep the full 0–1 range. */
const stretch = (n: number) => Math.max(0, Math.min(1, (n - 0.28) / 0.44));

/* ---------- Voronoi (jittered grid) ---------- */

type Cell = { d1: number; d2: number; id1: number; id2: number };

function voronoi(x: number, y: number, size: number, seed: number, out: Cell) {
  const gx = Math.floor(x / size);
  const gy = Math.floor(y / size);
  let d1 = Infinity;
  let d2 = Infinity;
  let id1 = 0;
  let id2 = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = gx + i;
      const cy = gy + j;
      const px = (cx + 0.15 + 0.7 * hash(cx, cy, seed)) * size;
      const py = (cy + 0.15 + 0.7 * hash(cx, cy, seed + 1)) * size;
      const d = Math.hypot(x - px, y - py);
      const id = (cx + 1000) * 4096 + (cy + 1000);
      if (d < d1) {
        d2 = d1;
        id2 = id1;
        d1 = d;
        id1 = id;
      } else if (d < d2) {
        d2 = d;
        id2 = id;
      }
    }
  }
  out.d1 = d1;
  out.d2 = d2;
  out.id1 = id1;
  out.id2 = id2;
}

/** Separable box blur, in place: softens a height field so lighting reads as rounded tissue. */
function blur(src: Float32Array, radius: number) {
  const tmp = new Float32Array(src.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += src[y * SIZE + Math.min(SIZE - 1, Math.max(0, x + k))];
      tmp[y * SIZE + x] = sum / span;
    }
  }
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += tmp[Math.min(SIZE - 1, Math.max(0, y + k)) * SIZE + x];
      src[y * SIZE + x] = sum / span;
    }
  }
}

const edgeHash = (a: number, b: number, seed: number) =>
  hash(Math.min(a, b) % 100003, Math.max(a, b) % 100019, seed);

/* ---------- Output ---------- */

function paint(fn: (x: number, y: number) => [number, number, number, number]) {
  const data = new ImageData(SIZE, SIZE);
  const p = data.data;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b, a] = fn(x, y);
      const k = (y * SIZE + x) * 4;
      p[k] = r;
      p[k + 1] = g;
      p[k + 2] = b;
      p[k + 3] = Math.max(0, Math.min(255, a * 255));
    }
  }
  return data;
}

/* ---------- Layers ---------- */

/** Fatty (yellow) patches of early injury: broad, soft, spreading from noise peaks. */
export function mottleFat() {
  return paint((x, y) => {
      const n = stretch(fbm(x / 64, y / 64, 11));
      const grain = 0.7 + 0.3 * valueNoise(x / 2.2, y / 2.2, 3);
      return [206, 150, 74, n * grain];
  });
}

/** Dark, congested blotches and grain of moderate damage. */
export function mottleDark() {
  return paint((x, y) => {
      const n = stretch(fbm(x / 30, y / 30, 23)) * 0.85 + valueNoise(x / 2.5, y / 2.5, 5) * 0.15;
      return [84, 20, 22, n];
  });
}

/**
 * Fibrous septa: a warped cell network. Main septa emerge first (in a random order per
 * segment), then a finer secondary network fills in as fibrosis deepens.
 * `density` 1 matches the fibrosis illustration; higher means smaller cells.
 */
export function scars(density: number) {
  const big = 62 / density;
  const fine = big * 0.55;
  const c = { d1: 0, d2: 0, id1: 0, id2: 0 };
  return paint((x, y) => {
      const wx = x + (fbm(x / 40, y / 40, 71) - 0.5) * 26;
      const wy = y + (fbm(x / 40, y / 40, 83) - 0.5) * 26;

      voronoi(wx, wy, big, 3, c);
      const e1 = (c.d2 - c.d1) / 2;
      const w1 = 1.8 + 2.4 * fbm(x / 22, y / 22, 9);
      const fray = 0.75 + 0.25 * valueNoise(x / 2, y / 2, 13); // fibrous, not drawn
      const line1 = Math.max(1 - e1 / w1, 0.35 * (1 - e1 / (w1 * 3.5)), 0) * fray;
      const birth1 = edgeHash(c.id1, c.id2, 41);

      voronoi(wx + 7, wy - 5, fine, 17, c);
      const e2 = (c.d2 - c.d1) / 2;
      const line2 = Math.max(1 - e2 / 1.3, 0);
      const birth2 = edgeHash(c.id1, c.id2, 57);

      const a = Math.max(line1 * (1 - 0.6 * birth1), line2 * (0.38 - 0.3 * birth2));
      return [228, 200, 158, a];
  });
}

/**
 * Regenerative nodules of cirrhosis, as two layers that *modulate* the liver artwork
 * rather than paint over it, so the healthy illustration's organ-scale lighting and
 * photographic grain carry through (the same liver, deteriorated):
 *
 *   shade  neutral-gray lighting (128 = no change), blended with `overlay`: rounded bumps
 *          lit from the upper left like the artwork, a faint wet sheen, occluded crevices
 *   tint   translucent per-nodule colour: ochre tops, red-brown crevices, varied per nodule
 *
 * Nodules are organic blobs: warped, rounded from their centres, of mixed sizes, with
 * smaller nodules filling the gaps between large ones and uneven tops. Each has its own
 * emergence time (alpha), so they rise one by one. `prominence` scales bump depth.
 */
export function nodules(prominence: number) {
  const N = SIZE * SIZE;
  const height = new Float32Array(N);
  const tone = new Float32Array(N);
  const birth = new Float32Array(N);
  const big = { d1: 0, d2: 0, id1: 0, id2: 0 };
  const small = { d1: 0, d2: 0, id1: 0, id2: 0 };

  const blob = (c: Cell, size: number, salt: number) => {
    const id = c.id1 % 9973;
    const r = size * 0.5 * (0.6 + 0.75 * hash(id, 7, salt)); // varied sizes
    const round = Math.max(0, 1 - c.d1 / r); // rounded from the centre, not faceted
    const sep = Math.min(1, (c.d2 - c.d1) / 5); // keeps neighbours apart
    return { h: Math.sqrt(round * (2 - round)) * sep * (0.7 + 0.5 * hash(id, 17, salt)), id };
  };

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const wx = x + (fbm(x / 34, y / 34, 101) - 0.5) * 24;
      const wy = y + (fbm(x / 34, y / 34, 113) - 0.5) * 24;
      voronoi(wx, wy, 36, 29, big);
      voronoi(wx + 11, wy - 7, 18, 47, small);
      const b = blob(big, 36, 3);
      const s = blob(small, 18, 5);
      const useSmall = s.h * 0.6 > b.h;
      const h = useSmall ? s.h * 0.6 : b.h;
      const i = y * SIZE + x;
      height[i] = h * (1 + (fbm(x / 11, y / 11, 131) - 0.5) * 0.18); // gently uneven tops
      tone[i] = hash(useSmall ? s.id + 5000 : b.id, 23, 11);
      birth[i] = hash(useSmall ? s.id + 5000 : b.id, 13, 61);
    }
  }

  // Soft, rounded relief: two blur passes remove the faceted creases between cells.
  blur(height, 2);
  blur(height, 2);

  const L = [-0.5, -0.66, 0.56];
  const Ll = Math.hypot(L[0], L[1], L[2]);
  const flat = L[2] / Ll; // diffuse of an un-bumped surface: shading is relative to it
  const Hv = [L[0] / Ll, L[1] / Ll, L[2] / Ll + 1];
  const Hl = Math.hypot(Hv[0], Hv[1], Hv[2]);
  const bump = 9 * prominence;

  const shade = new ImageData(SIZE, SIZE);
  const tint = new ImageData(SIZE, SIZE);
  const CREVICE = [88, 36, 26];
  const RED_BROWN = [128, 64, 36];
  const OCHRE = [182, 136, 56];

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const h = height[i];
      const hx = height[y * SIZE + Math.min(SIZE - 1, x + 1)] - height[y * SIZE + Math.max(0, x - 1)];
      const hy = height[Math.min(SIZE - 1, y + 1) * SIZE + x] - height[Math.max(0, y - 1) * SIZE + x];
      let nx = -hx * bump;
      let ny = -hy * bump;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const diffuse = Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / Ll);
      const sheen = Math.pow(Math.max(0, (nx * Hv[0] + ny * Hv[1] + nz * Hv[2]) / Hl), 28);
      const occl = 1 - Math.min(1, h / 0.35); // crevices
      const grain = (valueNoise(x / 1.4, y / 1.4, 191) - 0.5) * 0.06;

      const g = 0.5 + 0.5 * (diffuse - flat) + 0.12 * sheen - 0.14 * occl + grain;
      const v = Math.max(0, Math.min(255, g * 255));
      const a = 1 - 0.7 * birth[i];
      const k = i * 4;
      shade.data[k] = shade.data[k + 1] = shade.data[k + 2] = v;
      shade.data[k + 3] = a * 255;

      // Colour: crevice → red-brown body → ochre on the tops, shifted per nodule.
      const top = Math.min(1, Math.max(0, h * 0.9 + (tone[i] - 0.5) * 0.6));
      const col =
        top < 0.5
          ? CREVICE.map((c, j) => c + (RED_BROWN[j] - c) * (top / 0.5))
          : RED_BROWN.map((c, j) => c + (OCHRE[j] - c) * ((top - 0.5) / 0.5));
      tint.data[k] = col[0];
      tint.data[k + 1] = col[1];
      tint.data[k + 2] = col[2];
      tint.data[k + 3] = a * 255;
    }
  }
  return { shade, tint };
}

/** Every texture set the liver uses, by kind. Each returns named layers of pixel data. */
export type TextureKind = 'mottle' | 'scars' | 'nodules';
export function generate(kind: TextureKind, arg: number): Record<string, ImageData> {
  if (kind === 'mottle') return { fat: mottleFat(), dark: mottleDark() };
  if (kind === 'scars') return { scar: scars(arg) };
  const { shade, tint } = nodules(arg);
  return { nodule: tint, noduleShade: shade };
}
