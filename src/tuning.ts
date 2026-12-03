import { useDialKit } from 'dialkit';

/*
 * Live-tunable motion parameters. The DialKit panel only renders in development;
 * production uses these defaults. Values persist in localStorage while tuning.
 */

export function useHighlightTuning() {
  return useDialKit(
    'Highlight',
    {
      /** Edge spring stiffness. Lower is softer and trails the pointer more. */
      stiffness: [700, 80, 1500, 10],
      /** Damping ratio. 1 = no overshoot; lower allows a soft overshoot on reversal. */
      damping: [0.85, 0.4, 1.4, 0.01],
      /** Stretch of the surface: edge thinning at speed and lift while dragging. */
      elasticity: [0.3, 0, 1, 0.01],
      /** Low-pass on the selection edge so character/word jumps glide instead of snapping. */
      smoothing: [0.24, 0, 1, 0.01],
      /** How quickly the shape settles after release. */
      settleSpeed: [0.8, 0.3, 2.5, 0.05],
    },
    { id: 'highlight', persist: true },
  );
}

export type HighlightTuning = ReturnType<typeof useHighlightTuning>;

export function useToolbarTuning() {
  return useDialKit(
    'Toolbar',
    {
      placement: {
        type: 'select',
        options: [
          { value: 'above', label: 'A — Above selection' },
          { value: 'below', label: 'B — Below selection' },
        ],
        default: 'below',
      },
      entranceDelay: [150, 0, 600, 10],
      initialScale: [0.9, 0.6, 1, 0.01],
      motion: { type: 'spring', visualDuration: 0.2, bounce: 0.1 },
      verticalOffset: [6, 0, 24, 1],
      selectionGap: [2, 0, 32, 1],
    },
    { id: 'toolbar', persist: true },
  );
}

export type ToolbarTuning = ReturnType<typeof useToolbarTuning>;

export function useSelectionValidationTuning() {
  return useDialKit(
    'Selection Validation',
    {
      /** Rendered lines a selection needs before it can be visualized. */
      minimumLines: [3, 1, 8, 1],
      /** Peak horizontal travel of the nudge, in px. */
      shakeIntensity: [3, 0, 12, 0.5],
      shakeDuration: [220, 80, 600, 10],
      messageDuration: [2000, 500, 6000, 100],
      /** Pause after the selection ends before the message appears. */
      feedbackDelay: [130, 0, 600, 10],
    },
    { id: 'selection-validation', persist: true },
  );
}

export type SelectionValidationTuning = ReturnType<typeof useSelectionValidationTuning>;

export function useDeliverTransitionTuning(onAction: (path: string) => void) {
  return useDialKit(
    'Research → Deliver Transition',
    {
      /** Staggered: Deliver follows Research. Off: both cards start together. */
      staggered: true,
      researchStiffness: [240, 50, 800, 10],
      researchDamping: [28, 5, 60, 1],
      /** How long after Research starts moving Deliver begins to emerge (staggered only). */
      deliverDelay: [60, 0, 300, 5],
      /** Deliver rises from this far below its resting position. */
      deliverOffset: [10, 0, 40, 1],
      /** From the click until Deliver's content starts fading in. */
      contentDelay: [220, 0, 600, 10],
      contentFade: [150, 50, 600, 10],
      /** Strength of Deliver's shadow once separated (0 = flat). */
      separation: [0.6, 0, 1, 0.01],
      overshoot: {
        /** One subtle push past the resting position as Deliver arrives. */
        enabled: false,
        mode: {
          type: 'select',
          options: [
            { value: 'combined', label: 'Combined' },
            { value: 'position', label: 'Position overshoot' },
            { value: 'scale', label: 'Scale overshoot' },
            { value: 'none', label: 'None' },
          ],
          default: 'combined',
        },
        /** Peak scale of the push (Deliver travels at 0.98 and rests at 1). */
        scale: [1.015, 1, 1.06, 0.001],
        /** Peak travel past the resting position, in px. */
        position: [3, 0, 12, 0.5],
        /** Travel uses this stiffness critically damped; the recoil settles on stiffness + damping. */
        deliverStiffness: [260, 50, 800, 10],
        deliverDamping: [24, 5, 60, 1],
      },
      toggle: { type: 'action', label: 'Toggle Deliver (replay)' },
    },
    { id: 'deliver-transition', persist: true, onAction },
  );
}

export type DeliverTransitionTuning = ReturnType<typeof useDeliverTransitionTuning>;

export function useVisualizationTriggerTuning() {
  return useDialKit(
    'Visualization Trigger',
    {
      /** A: select text, then Visualize on the toolbar. B: hover the margin marker, click it. */
      version: {
        type: 'select',
        options: [
          { value: 'a', label: 'A: Select + Toolbar' },
          { value: 'b', label: 'B: Hover + Click' },
        ],
        default: 'b',
      },
      /** B: how long the pointer rests on the marker before the passage previews. */
      hoverDelay: [120, 0, 600, 10],
      /** B: time for the preview highlight to cover the passage. */
      revealDuration: [380, 80, 1200, 10],
      /** B: Sweep selects the passage character by character; Fade shows it all at once. */
      animation: {
        type: 'select',
        options: [
          { value: 'sweep', label: 'Sweep' },
          { value: 'fade', label: 'Fade' },
        ],
        default: 'sweep',
      },
      /** B: time for the preview to clear when the pointer leaves without clicking. */
      removalDuration: [200, 60, 800, 10],
    },
    { id: 'visualization-trigger', persist: true },
  );
}

export type VisualizationTriggerTuning = ReturnType<typeof useVisualizationTriggerTuning>;
