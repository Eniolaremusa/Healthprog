import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { placeNearSelection, type Anchor } from './placement';
import type { SelectionValidationTuning, ToolbarTuning } from './tuning';

export const HINT_MESSAGE = 'Select a little more text to visualize.';

const FALLBACK_SIZE = { width: 220, height: 30 };

type Props = {
  /** Settled selection that is too short; null hides the hint. */
  anchor: Anchor | null;
  /** Changes whenever the selection changes, which cancels or restarts the hint. */
  anchorKey: string;
  containerRef: RefObject<HTMLElement>;
  validation: SelectionValidationTuning;
  /** Shares gap with the toolbar so both sit the same distance from the selection. */
  toolbar: ToolbarTuning;
};

/**
 * A gentle nudge shown in place of the toolbar when a selection is too short to visualize.
 * Appears after a short pause, shakes once, and dismisses itself; the highlight stays so
 * the reader can extend the selection.
 */
export function SelectionHint({ anchor, anchorKey, containerRef, validation, toolbar }: Props) {
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState(FALLBACK_SIZE);
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  // Show after the feedback delay, hide after the display duration. A new or cleared
  // selection cancels both timers.
  useEffect(() => {
    setVisible(false);
    if (!anchor) return;
    const show = window.setTimeout(() => setVisible(true), validation.feedbackDelay);
    const hide = window.setTimeout(
      () => setVisible(false),
      validation.feedbackDelay + validation.messageDuration,
    );
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
    // Restart only when the selection changes, not when bounds are re-measured.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorKey, anchor === null]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (visible && el && (el.offsetWidth !== size.width || el.offsetHeight !== size.height)) {
      setSize({ width: el.offsetWidth, height: el.offsetHeight });
    }
  }, [visible, size]);

  const container = containerRef.current;
  const pos =
    anchor && container ? placeNearSelection(anchor, container, size, 'above', toolbar.selectionGap) : null;

  const i = validation.shakeIntensity;
  const shake = reduceMotion || i === 0 ? undefined : { x: [0, -i, i, -i * 0.6, i * 0.3, 0] };

  return (
    <AnimatePresence>
      {visible && pos && (
        <motion.div
          key={anchorKey}
          className="selection-hint-position"
          style={{ x: pos.x, y: pos.y }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.16, ease: 'easeIn' } }}
          transition={{ duration: 0.12, ease: 'easeOut' }}
          data-highlight-ignore
        >
          {/* The shake lives on an inner element so it never fights the positioning transform. */}
          <motion.div
            ref={ref}
            className="selection-hint"
            role="status"
            aria-live="polite"
            animate={shake}
            transition={{ duration: validation.shakeDuration / 1000, ease: 'easeInOut' }}
          >
            {HINT_MESSAGE}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
