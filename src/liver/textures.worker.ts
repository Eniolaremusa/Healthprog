/// <reference lib="webworker" />
import { SIZE, generate, type TextureKind } from './textures';

/*
 * Generates and PNG-encodes liver textures off the main thread, so opening the panel or
 * moving a texture slider never blocks scrubbing.
 */

type Request = { id: number; kind: TextureKind; arg: number };

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const layers = generate(data.kind, data.arg);
  const blobs: Record<string, Blob> = {};
  for (const [name, image] of Object.entries(layers)) {
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    blobs[name] = await canvas.convertToBlob({ type: 'image/png' });
  }
  (self as unknown as Worker).postMessage({ id: data.id, blobs });
};
