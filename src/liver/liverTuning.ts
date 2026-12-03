import { DialStore, useDialKit } from 'dialkit';

/*
 * Live controls for the liver's continuous disease progression ("Liver Transformation").
 * Progress runs 0 → 4: Healthy 0, Early injury 1, Moderate damage 2, Fibrosis 3, Cirrhosis 4.
 * Layer thresholds are in the same units, so each layer can start and finish anywhere.
 */

const PANEL_ID = 'liver-transformation';

const curve = (fallback: string) => ({
  type: 'select' as const,
  options: [
    { value: 'linear', label: 'Linear' },
    { value: 'easeIn', label: 'Ease in' },
    { value: 'easeOut', label: 'Ease out' },
    { value: 'easeInOut', label: 'Ease in-out' },
  ],
  default: fallback,
});

export function useLiverTuning() {
  return useDialKit(
    'Liver Transformation',
    {
      reset: { type: 'action', label: 'Reset liver to defaults' },
      /** Show one layer on its own to see what it contributes. */
      isolate: {
        type: 'select',
        options: [
          { value: 'all', label: 'All layers' },
          { value: 'colour', label: 'Colour only' },
          { value: 'texture', label: 'Texture only' },
          { value: 'scars', label: 'Scars only' },
          { value: 'nodules', label: 'Nodules only' },
          { value: 'shape', label: 'Shape & size only' },
        ],
        default: 'all',
      },
      layers: {
        colour: true,
        texture: true,
        scars: true,
        nodules: true,
        shape: true,
      },
      intensity: {
        colour: [1, 0, 1.5, 0.01],
        texture: [1, 0, 2, 0.01],
        scarVisibility: [0.7, 0, 1, 0.01],
        /** Cell density of the septa network. 1 matches the fibrosis illustration. */
        scarDensity: [1, 0.5, 2.5, 0.05],
        noduleVisibility: [0.8, 0, 1, 0.01],
        /** Bump height of each nodule: stronger light and shadow. */
        noduleProminence: [1, 0.2, 2.5, 0.05],
        /** Fine lumpiness of the silhouette in late disease. The organ never resizes. */
        shape: [1, 0, 2, 0.01],
      },
      curves: {
        /**
         * Easing between neighbouring stage colours. Ease in-out leaves each stage gently
         * (no visible jump just off Healthy); colour still leads because the texture, scar
         * and nodule layers start later.
         */
        colour: curve('easeInOut'),
        /** Easing of every other layer between its start and end threshold. */
        layers: curve('easeInOut'),
      },
      /**
       * The illustration moves like a weighted object hung from its top edge: it's carried a
       * little toward the scrub direction while its lower body trails behind, then swings
       * gently back to rest when the dial stops. Never scales, never moves on its own.
       */
      organicMotion: {
        motionEnabled: true,
        /** Horizontal carry (px) at full scrubbing speed. */
        carryDistance: [5, 0, 12, 0.1],
        /** Swing (degrees, about the top edge) at full scrubbing speed. */
        swingAngle: [1.5, 0, 4, 0.05],
        /** How quickly it picks up the dial's speed (spring stiffness). Lower = heavier. */
        responsiveness: [60, 20, 300, 5],
        /** Damping of the carry back to rest: 1 = no bounce, above 1 = slower glide. */
        settlingDamping: [1, 0.7, 2, 0.01],
        /** How far the swing trails the carry and eases past rest once. 0 = locked together. */
        swingFollowThrough: [0.5, 0, 1, 0.01],
      },
      thresholds: {
        textureStart: [0.15, 0, 4, 0.05],
        textureEnd: [2.2, 0, 4, 0.05],
        scarStart: [1.4, 0, 4, 0.05],
        scarEnd: [3, 0, 4, 0.05],
        noduleStart: [3, 0, 4, 0.05],
        noduleEnd: [4, 0, 4, 0.05],
        shapeStart: [3, 0, 4, 0.05],
        shapeEnd: [4, 0, 4, 0.05],
      },
    },
    {
      id: PANEL_ID,
      persist: true,
      onAction: (action) => action === 'reset' && DialStore.resetValues(PANEL_ID),
    },
  );
}

export type LiverTuning = ReturnType<typeof useLiverTuning>;
