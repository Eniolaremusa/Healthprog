import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import type { LiverTuning } from './liverTuning';
import { SIZE } from './textures';
import { textures } from './textureClient';

/*
 * One persistent liver that deteriorates continuously, instead of five images swapped.
 *
 * The healthy illustration is the subject throughout. The gallbladder is cut out onto its
 * own layer (it never changes) and every disease change is a separate layer, each with its
 * own progression curve:
 *
 *   colour    a colour matrix interpolated between per-stage target tones
 *   texture   fatty yellow patches, then dark congested blotches (spreading, not fading)
 *   scars     fibrous septa that emerge segment by segment, then densify
 *   nodules   lit regenerative nodules that rise one by one
 *   shape     silhouette lumpiness (displacement) and organ size (swells, then shrinks)
 *
 * Progress runs 0–4 (Healthy … Cirrhosis) and is applied directly, with no easing in time:
 * the liver is exactly where the dial is.
 */

export type LiverMorphHandle = {
  setProgress: (p: number) => void;
  /** Organic motion: shift (px) and tilt (deg) of the whole illustration, about its centre. */
  setMotion: (x: number, rotate: number) => void;
};

const BASE = '/assets/liver/liver-base.png';
const GALLBLADDER = '/assets/liver/liver-gallbladder.png';
/**
 * Drawing margin around the 512×512 artwork. The liver's right tip touches the artwork's
 * edge (x = 511), so without room around it any edge displacement gets cropped. The SVG is
 * enlarged by the same margin and offset, so the liver itself keeps its size and position.
 */
const PAD = 40;
const DISPLAY = 320; // on-screen size of the 512 artwork, as before
const PX = DISPLAY / SIZE;

/** Mean colour of the healthy liver, and the target mean tone at each stage. */
const HEALTHY = [143, 47, 35];
/** `contrast` below 1 flattens the glossy highlights: diseased tissue reads more matte. */
const STAGE_TONES = [
  { rgb: HEALTHY, mix: 0, contrast: 1 },
  { rgb: [158, 76, 50], mix: 0.72, contrast: 0.78 }, // early injury: orange-brown, fatty
  { rgb: [138, 56, 44], mix: 0.75, contrast: 0.8 }, // moderate damage: muted red-brown
  { rgb: [118, 48, 40], mix: 0.8, contrast: 0.7 }, // fibrosis: deep maroon
  { rgb: [106, 64, 36], mix: 0.85, contrast: 0.82 }, // cirrhosis: brown-olive, keeps organ volume
];

const LUM = [0.3, 0.59, 0.11];
const IDENTITY = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

/**
 * Colour matrix that maps the healthy liver's mean colour exactly to `rgb`. It keeps
 * `1 - mix` of the original chroma, so the illustration's own detail survives, and scales
 * the luminance detail by `contrast`.
 */
function toneMatrix({ rgb, mix, contrast }: { rgb: number[]; mix: number; contrast: number }) {
  if (mix === 0) return IDENTITY;
  const L = HEALTHY.reduce((s, c, i) => s + c * LUM[i], 0);
  const rows: number[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const gain = (contrast * mix * rgb[ch]) / L;
    for (let k = 0; k < 3; k++) rows.push((ch === k ? 1 - mix : 0) + gain * LUM[k]);
    const offset = rgb[ch] - (1 - mix) * HEALTHY[ch] - contrast * mix * rgb[ch];
    rows.push(0, offset / 255);
  }
  rows.push(0, 0, 0, 1, 0);
  return rows;
}
const STAGE_MATRICES = STAGE_TONES.map(toneMatrix);

const EASE: Record<string, (t: number) => number> = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => t * t * (3 - 2 * t),
};

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Interpolate per-stage keyframes at progress p, easing within each segment. */
function atStage<T>(keys: T[], p: number, ease: (t: number) => number, blend: (a: T, b: T, t: number) => T) {
  const i = Math.min(keys.length - 2, Math.max(0, Math.floor(p)));
  return blend(keys[i], keys[i + 1], ease(clamp01(p - i)));
}

/** A layer's 0–1 amount between its start and end thresholds. */
function ramp(p: number, start: number, end: number, ease: (t: number) => number) {
  if (end <= start) return p >= end ? 1 : 0;
  return ease(clamp01((p - start) / (end - start)));
}

type Textures = { fat?: string; dark?: string; scar?: string; nodule?: string; noduleShade?: string };

export const LiverMorph = forwardRef<LiverMorphHandle, { tuning: LiverTuning; label: string; progress: number }>(
  function LiverMorph({ tuning, label, progress }, ref) {
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const id = (name: string) => `liver-${uid}-${name}`;

    const [tex, setTex] = useState<Textures>({});
    const root = useRef<SVGSVGElement>(null);
    const latest = useRef({ p: progress, tuning });
    latest.current.tuning = tuning;

    const apply = useCallback(() => {
      const svg = root.current;
      if (!svg) return;
      const { p, tuning: t } = latest.current;
      const q = (sel: string) => svg.querySelector<SVGElement>(sel);
      const on = (layer: keyof LiverTuning['layers']) =>
        t.layers[layer] && (t.isolate === 'all' || t.isolate === layer);
      const layerEase = EASE[t.curves.layers] ?? EASE.easeInOut;
      const th = t.thresholds;
      const I = t.intensity;

      // Colour: stage tones, eased within each segment, scaled toward identity by intensity.
      const colourEase = EASE[t.curves.colour] ?? EASE.easeInOut;
      const m = on('colour')
        ? atStage(STAGE_MATRICES, p, colourEase, (a, b, k) => a.map((v, i) => lerp(v, b[i], k)))
        : IDENTITY;
      const tinted = m.map((v, i) => lerp(IDENTITY[i], v, I.colour));
      q('[data-l="tone"]')?.setAttribute('values', tinted.map((v) => v.toFixed(4)).join(' '));

      // Threshold reveal: features with higher encoded alpha appear first.
      const reveal = (key: string, amount: number, floor: number, slope: number, opacity: number) => {
        const T = lerp(1.02, floor, amount);
        q(`[data-l="${key}-a"]`)?.setAttribute('slope', String(slope));
        q(`[data-l="${key}-a"]`)?.setAttribute('intercept', String(-T * slope));
        const img = q(`[data-l="${key}"]`);
        img?.setAttribute('opacity', String(amount > 0 ? clamp01(opacity) : 0));
      };

      const span = th.textureEnd - th.textureStart;
      const fat = on('texture') ? ramp(p, th.textureStart, th.textureStart + span * 0.7, layerEase) : 0;
      const dark = on('texture') ? ramp(p, th.textureStart + span * 0.4, th.textureEnd, layerEase) : 0;
      const scar = on('scars') ? ramp(p, th.scarStart, th.scarEnd, layerEase) : 0;
      const nod = on('nodules') ? ramp(p, th.noduleStart, th.noduleEnd, layerEase) : 0;

      reveal('fat', fat, 0.35, 1.8, I.texture * 0.55 * (1 - 0.7 * scar) * (1 - 0.4 * nod));
      reveal('dark', dark, 0.4, 2.5, I.texture * 0.65 * (1 - 0.5 * nod));
      reveal('scar', scar, 0.05, 1.8, I.scarVisibility * (1 - 0.6 * nod));
      reveal('nodule', nod, 0.25, 6, I.noduleVisibility * 0.55);
      reveal('noduleShade', nod, 0.25, 6, I.noduleVisibility);

      // Shape: a fine, local roughening of the silhouette late in the progression. The organ
      // never scales, so its size and landmarks stay fixed across every stage.
      const lump = on('shape') ? ramp(p, th.shapeStart, th.shapeEnd, layerEase) * I.shape : 0;
      q('[data-l="displace"]')?.setAttribute('scale', (lump * 5).toFixed(2));
      q('[data-l="organ"]')?.setAttribute('filter', lump > 0.001 ? `url(#${id('shape')})` : '');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        setProgress: (p: number) => {
          if (Math.abs(p - latest.current.p) < 1e-4) return;
          latest.current.p = p;
          apply();
        },
        setMotion: (x: number, rotate: number) => {
          const svg = root.current;
          if (!svg) return;
          // Below a hundredth of a pixel, drop the transform so the rest state is exact.
          svg.style.transform =
            Math.abs(x) < 0.01 && Math.abs(rotate) < 0.002
              ? ''
              : `translate3d(${x.toFixed(3)}px, 0, 0) rotate(${rotate.toFixed(4)}deg)`;
        },
      }),
      [apply],
    );

    // Tuning changes and newly generated textures re-apply at the current progress.
    useEffect(apply, [apply, tuning, tex]);

    // Textures come from a Web Worker (never blocking scrubbing) and are cached, so a
    // remount is instant. Septa and nodules regenerate, debounced, when their density or
    // prominence changes.
    const useTexture = (kind: 'mottle' | 'scars' | 'nodules', arg: number, delay: number) =>
      useEffect(() => {
        let live = true;
        const h = window.setTimeout(
          () => textures(kind, arg).then((urls) => live && setTex((t) => ({ ...t, ...urls }))),
          delay,
        );
        return () => {
          live = false;
          window.clearTimeout(h);
        };
      }, [kind, arg, delay]);
    useTexture('mottle', 0, 0);
    useTexture('scars', tuning.intensity.scarDensity, 120);
    useTexture('nodules', tuning.intensity.noduleProminence, 120);

    const revealFilter = (key: string) => (
      <filter id={id(key)} colorInterpolationFilters="sRGB" x="0" y="0" width="1" height="1">
        <feComponentTransfer>
          <feFuncA data-l={`${key}-a`} type="linear" slope="1" intercept="0" />
        </feComponentTransfer>
      </filter>
    );

    const overlay = (key: keyof Textures, blend?: 'overlay') =>
      tex[key] && (
        <image
          data-l={key}
          style={blend ? { mixBlendMode: blend } : undefined}
          href={tex[key]}
          width={SIZE}
          height={SIZE}
          filter={`url(#${id(key)})`}
          opacity={0}
          preserveAspectRatio="none"
        />
      );

    return (
      <svg
        ref={root}
        className="viz-image liver-morph"
        viewBox={`${-PAD} ${-PAD} ${SIZE + 2 * PAD} ${SIZE + 2 * PAD}`}
        width={(SIZE + 2 * PAD) * PX}
        height={(SIZE + 2 * PAD) * PX}
        overflow="visible"
        style={{
          width: (SIZE + 2 * PAD) * PX,
          height: (SIZE + 2 * PAD) * PX,
          left: `calc(0.09% - ${PAD * PX}px)`,
          top: `calc(2.97% - ${PAD * PX}px)`,
        }}
        role="img"
        aria-label={label}
      >
        <defs>
          <filter id={id('tone')} colorInterpolationFilters="sRGB">
            <feColorMatrix data-l="tone" type="matrix" values={IDENTITY.join(' ')} />
          </filter>
          {revealFilter('fat')}
          {revealFilter('dark')}
          {revealFilter('scar')}
          {revealFilter('nodule')}
          {revealFilter('noduleShade')}
          <filter id={id('shape')} filterUnits="userSpaceOnUse" x={-PAD} y={-PAD} width={SIZE + 2 * PAD} height={SIZE + 2 * PAD}>
            <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves={2} seed={7} result="noise" />
            <feDisplacementMap
              data-l="displace"
              in="SourceGraphic"
              in2="noise"
              scale="0"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
          <mask id={id('mask')} maskUnits="userSpaceOnUse" x="0" y="0" width={SIZE} height={SIZE} style={{ maskType: 'alpha' }}>
            <image href={BASE} width={SIZE} height={SIZE} />
          </mask>
        </defs>

        <g>
          <g data-l="organ">
            {/* One isolated group: overlays blend with the toned artwork beneath them. */}
            <g mask={`url(#${id('mask')})`} style={{ isolation: 'isolate' }}>
              <image href={BASE} width={SIZE} height={SIZE} filter={`url(#${id('tone')})`} />
              {overlay('fat')}
              {overlay('dark')}
              {overlay('scar')}
              {overlay('nodule')}
              {overlay('noduleShade', 'overlay')}
            </g>
          </g>
          <image href={GALLBLADDER} width={SIZE} height={SIZE} />
        </g>
      </svg>
    );
  },
);
