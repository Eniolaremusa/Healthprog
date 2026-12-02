import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import type { ToolbarTuning } from './tuning';
import { placeNearSelection, type Anchor, type Placement } from './placement';

const actions = [
  { id: 'visualize', label: 'Visualize', icon: '/assets/icon-visual-intelligence.svg' },
  { id: 'highlight', label: 'Highlight', icon: '/assets/icon-marker.svg' },
  { id: 'summarize', label: 'Summarize', icon: '/assets/icon-list-sparkle.svg' },
] as const;

export type ToolbarAction = (typeof actions)[number]['id'];

export type { Anchor } from './placement';
/** Fallback size before the toolbar has been measured. */
const FALLBACK_SIZE = { width: 82, height: 30 };

type Props = {
  /** Settled selection bounds; null hides the toolbar. */
  anchor: Anchor | null;
  /** Changes whenever the selection itself changes, which restarts the entrance delay. */
  anchorKey: string;
  containerRef: RefObject<HTMLElement>;
  tuning: ToolbarTuning;
  active?: ToolbarAction;
  onAction?: (action: ToolbarAction) => void;
  onDismiss?: () => void;
};

export function SelectionToolbar({ anchor, anchorKey, containerRef, tuning, active, onAction, onDismiss }: Props) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState(FALLBACK_SIZE);
  const [, setViewportTick] = useState(0);
  const [focusIndex, setFocusIndex] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Reveal only after the selection has rested for the entrance delay; any change or
  // clear before then cancels the pending entrance.
  useEffect(() => {
    if (!anchor) {
      setOpen(false);
      return;
    }
    setOpen(false);
    const id = window.setTimeout(() => setOpen(true), tuning.entranceDelay);
    return () => window.clearTimeout(id);
    // Restart only when the selection changes, not when bounds are re-measured.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorKey, anchor === null]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (open && el && (el.offsetWidth !== size.width || el.offsetHeight !== size.height)) {
      setSize({ width: el.offsetWidth, height: el.offsetHeight });
    }
  }, [open, size]);

  // Viewport clamping depends on scroll position and window size.
  useEffect(() => {
    if (!open) return;
    const update = () => setViewportTick((t) => t + 1);
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [open]);

  const container = containerRef.current;
  const { placement, x, y } =
    anchor && container
      ? placeNearSelection(anchor, container, size, tuning.placement as Placement, tuning.selectionGap)
      : { placement: tuning.placement as Placement, x: 0, y: 0 };

  const above = placement === 'above';
  // The toolbar emerges from the selection: from below when above it, from above when below it.
  const enterOffset = above ? tuning.verticalOffset : -tuning.verticalOffset;
  const spring = tuning.motion as Transition;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = actions.length - 1;
    let next = focusIndex;
    if (e.key === 'ArrowRight') next = focusIndex === last ? 0 : focusIndex + 1;
    else if (e.key === 'ArrowLeft') next = focusIndex === 0 ? last : focusIndex - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else if (e.key === 'Escape') {
      e.preventDefault();
      onDismiss?.();
      return;
    } else return;
    e.preventDefault();
    setFocusIndex(next);
    buttonRefs.current[next]?.focus();
  };

  return (
    <AnimatePresence>
      {open && anchor && (
        <motion.div
          ref={ref}
          key="toolbar"
          className="selection-toolbar"
          role="toolbar"
          aria-label="Selection actions"
          aria-orientation="horizontal"
          data-highlight-ignore
          data-placement={placement}
          onKeyDown={onKeyDown}
          style={{ transformOrigin: above ? '50% 100%' : '50% 0%' }}
          initial={{ opacity: 0, scale: tuning.initialScale, x, y: y + enterOffset }}
          animate={{ opacity: 1, scale: 1, x, y }}
          exit={{
            opacity: 0,
            scale: (1 + tuning.initialScale) / 2,
            transition: { duration: 0.12, ease: [0.4, 0, 1, 1] },
          }}
          transition={{ ...spring, opacity: { duration: 0.14, ease: 'easeOut' } }}
        >
          {actions.map((a, i) => (
            <button
              key={a.id}
              ref={(el) => (buttonRefs.current[i] = el)}
              type="button"
              tabIndex={i === focusIndex ? 0 : -1}
              className={a.id === active ? 'toolbar-button is-active' : 'toolbar-button'}
              aria-label={a.label}
              title={a.label}
              // Keep the text selection alive when pressing a toolbar button.
              onMouseDown={(e) => e.preventDefault()}
              onFocus={() => setFocusIndex(i)}
              onClick={() => onAction?.(a.id)}
            >
              <img src={a.icon} alt="" width={14} height={14} />
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
