import { SIZE, generate, type TextureKind } from './textures';

/*
 * Texture requests, served from a Web Worker and cached by (kind, setting). Reopening the
 * panel reuses the cached images instantly; a few recent settings per kind are kept so
 * dragging a density slider back and forth doesn't regenerate.
 */

type Urls = Record<string, string>;

const cache = new Map<string, Promise<Urls>>();
const recent: Record<TextureKind, string[]> = { mottle: [], scars: [], nodules: [] };
const KEEP = 4;

let worker: Worker | null | undefined;
let nextId = 0;
const pending = new Map<number, (blobs: Record<string, Blob>) => void>();

function getWorker() {
  if (worker !== undefined) return worker;
  try {
    worker =
      typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
        ? new Worker(new URL('./textures.worker.ts', import.meta.url), { type: 'module' })
        : null;
    worker?.addEventListener('message', ({ data }) => {
      pending.get(data.id)?.(data.blobs);
      pending.delete(data.id);
    });
  } catch {
    worker = null;
  }
  return worker;
}

/** Fallback for browsers without OffscreenCanvas: generate on the main thread, once idle. */
function generateHere(kind: TextureKind, arg: number): Promise<Record<string, Blob>> {
  return new Promise((resolve) =>
    setTimeout(async () => {
      const out: Record<string, Blob> = {};
      for (const [name, image] of Object.entries(generate(kind, arg))) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = SIZE;
        canvas.getContext('2d')!.putImageData(image, 0, 0);
        out[name] = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
      }
      resolve(out);
    }, 0),
  );
}

export function textures(kind: TextureKind, arg = 0): Promise<Urls> {
  const key = `${kind}:${arg}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const w = getWorker();
  const blobs = w
    ? new Promise<Record<string, Blob>>((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        w.postMessage({ id, kind, arg });
      })
    : generateHere(kind, arg);
  const urls = blobs.then((b) => Object.fromEntries(Object.entries(b).map(([n, blob]) => [n, URL.createObjectURL(blob)])));
  cache.set(key, urls);

  // Evict (and release) the oldest setting of this kind beyond the few kept.
  const list = recent[kind];
  list.push(key);
  while (list.length > KEEP) {
    const old = list.shift()!;
    cache.get(old)?.then((u) => Object.values(u).forEach(URL.revokeObjectURL));
    cache.delete(old);
  }
  return urls;
}
