import { DialStore, useDialKit } from 'dialkit';

/*
 * Live-tunable parameters for the disease-progression scrub dial.
 * Kept beside tuning.ts (same DialKit conventions) as its own panel: "Scrub Dial".
 * Units: distances in ticks (strokes), sizes in px, durations in ms.
 */

export type ScrubMode = 'continuous' | 'magnetic' | 'strong';

export function useScrubDialTuning() {
  return useDialKit(
    'Scrub Dial',
    {
      reset: { type: 'action', label: 'Reset scrub dial to defaults' },
      mode: {
        type: 'select',
        options: [
          { value: 'continuous', label: 'Continuous' },
          { value: 'magnetic', label: 'Magnetic' },
          { value: 'strong', label: 'Strong Magnetic' },
        ],
        default: 'magnetic',
      },
      magnetism: {
        /** 0 = no pull, 1 = full detent (the indicator holds at the notch while the pointer drifts). */
        snapStrength: [0.85, 0, 1, 0.01],
        /** Reach of each checkpoint's pull, in strokes. Stages are 10–12 strokes apart. */
        snapRadius: [2, 0.5, 4, 0.1],
        /** Distance (strokes) at which the checkpoint clicks in, once the user has slowed. */
        activation: [0.2, 0.05, 1, 0.01],
        /** Distance (strokes) at which an engaged checkpoint lets go. Keep above activation. */
        release: [0.55, 0.1, 1.5, 0.01],
      },
      spring: {
        stiffness: [520, 100, 1500, 10],
        /** Damping ratio: 1 = no overshoot. */
        damping: [0.85, 0.3, 1.5, 0.01],
        mass: [1, 0.3, 3, 0.05],
        /** Extra bounce on the checkpoint click only: overshoot then a quick recoil. */
        overshoot: [0.35, 0, 1, 0.01],
      },
      wave: {
        /** Lift (px) of the stroke under the scrub position. */
        amplitude: [22, 0, 48, 1],
        /** Strokes beyond this distance never move. */
        influenceRadius: [6, 1, 12, 0.5],
        /** Width of the swell (gaussian sigma, in strokes). Larger = broader, softer wave. */
        falloff: [1.9, 0.5, 5, 0.1],
        /** 0 = strokes track the wave rigidly; 1 = they lag and settle with a soft spring. */
        followThrough: [0.5, 0, 1, 0.01],
      },
      stroke: {
        activeHeight: [80, 40, 120, 1],
        inactiveHeight: [24, 12, 40, 1],
        /** Visual thickness (px) of the engaged / wave-peak stroke. Resting strokes stay 2px. */
        thickness: [3, 2, 6, 0.5],
        /** How far the wave darkens strokes toward the indicator gray (0 = colour never changes). */
        colorTransition: [0.75, 0, 1, 0.01],
        /** The dark gray the wave darkens strokes toward (the scrub position's colour). */
        gray: '#44403b',
      },
      autoFinish: {
        /** On release between checkpoints, glide to one instead of stopping in between. */
        enabled: true,
        /**
         * Friction as a per-millisecond deceleration rate (iOS scroll views use 0.998 / 0.99).
         * Lower = more friction: flicks travel less far before the nearest notch is chosen.
         */
        friction: [0.995, 0.98, 0.999, 0.001],
        /** While still holding, pausing between checkpoints this long (ms) finishes to the nearest. */
        holdDelay: [1000, 200, 3000, 50],
        /** How much of the release velocity (the force of the flick) carries into the glide. */
        force: [1, 0, 3, 0.05],
        /** The spring that carries the dial into the chosen notch. */
        settleStiffness: [220, 60, 800, 10],
        settleDamping: [0.9, 0.4, 1.5, 0.01],
      },
      checkpoint: {
        /** Growth of a checkpoint stroke as the scrub position approaches it. */
        expansionScale: [1.25, 1, 1.8, 0.01],
        labelDuration: [150, 60, 400, 10],
        labelScale: [0.9, 0.6, 1, 0.01],
      },
    },
    {
      id: 'scrub-dial',
      persist: true,
      onAction: (action) => action === 'reset' && DialStore.resetValues('scrub-dial'),
    },
  );
}

export type ScrubDialTuning = ReturnType<typeof useScrubDialTuning>;

/**
 * Movement modes scale the slider values so all three can be compared with one set of
 * sliders. "Magnetic" uses the sliders as-is; the others derive from them.
 */
export function resolveMode(t: ScrubDialTuning) {
  const mode = t.mode as ScrubMode;
  const m = t.magnetism;
  if (mode === 'continuous') {
    return { strength: 0, radius: m.snapRadius, dwellSnap: false, overshoot: 0, expansion: 1 };
  }
  if (mode === 'strong') {
    return {
      strength: 1,
      radius: m.snapRadius * 1.4,
      dwellSnap: true,
      overshoot: Math.min(1, t.spring.overshoot * 1.6 + 0.15),
      expansion: 1 + (t.checkpoint.expansionScale - 1) * 1.5,
    };
  }
  return {
    strength: m.snapStrength,
    radius: m.snapRadius,
    dwellSnap: true,
    overshoot: t.spring.overshoot,
    expansion: t.checkpoint.expansionScale,
  };
}
