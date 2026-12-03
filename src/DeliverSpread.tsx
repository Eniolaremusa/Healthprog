import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
  type AnimationPlaybackControls,
  type Transition,
} from 'motion/react';
import type { DeliverTransitionTuning } from './tuning';

/** Both cards are this wide in every layout, so the transition never needs to resize. */
const CARD_WIDTH = 528;
/** In the reading view Research sits half a card right of its column, i.e. centred. */
const CENTRE_OFFSET = CARD_WIDTH / 2;
/** Below this width the cards stack vertically instead of sitting side by side. */
const WIDE_QUERY = '(min-width: 1100px)';
/** Shadow fades in alongside the separation, a beat after Deliver starts moving. */
const EASE_OUT = [0.23, 1, 0.32, 1] as const;
/** Deliver's size while parked behind Research; it grows to 1 as it travels out. */
const PARKED_SCALE = 0.98;
/** Travel progress at which Deliver pushes into place (near the end, as Research settles). */
const PUSH_AT = 0.85;
/** Time to reach the push peak; the settle back is spring-driven. */
const PUSH_RISE = 0.09;

type OvershootMode = 'combined' | 'position' | 'scale' | 'none';

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}

type Props = {
  open: boolean;
  tuning: DeliverTransitionTuning;
  /** Render the Research card. Receives the motion props to spread onto its root. */
  research: (motionProps: {
    initial: false;
    animate: { x: number };
    transition: Transition;
    style: CSSProperties;
  }) => ReactNode;
  deliver: ReactNode;
};

/**
 * Research → Deliver choreography. Both cards stay mounted and keep their size; the layout
 * is the final two-column grid, and the reading view is expressed as transforms on top of
 * it (Research shifted to the centre, Deliver parked behind it). Only transform and opacity
 * animate, on springs, so the motion is smooth and can reverse mid-flight.
 *
 * Deliver moves on two layers:
 * - the shell travels out from behind Research on a critically damped spring (no overshoot);
 * - an inner "push" layer adds one recoil as it arrives — a quick rise to a small positional
 *   and/or scale peak, then a spring settle — so it presses into place instead of sliding.
 */
export function DeliverSpread({ open, tuning, research, deliver }: Props) {
  const wide = useMediaQuery(WIDE_QUERY);
  const reduceMotion = useReducedMotion();
  const shellRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  // Deliver is hidden only once it has fully retreated, so it never pops out of view.
  const [parked, setParked] = useState(!open);

  const o = tuning.overshoot;
  const mode: OvershootMode = o.enabled ? (o.mode as OvershootMode) : 'none';
  const usesScale = mode === 'combined' || mode === 'scale';
  const usesPosition = mode === 'combined' || mode === 'position';

  // Shell travel, and the push layer's extra offset/scale on top of it.
  const shellX = useMotionValue(wide && !open ? -CENTRE_OFFSET : 0);
  const pushX = useMotionValue(0);
  const pushScale = useMotionValue(1);
  const progress = useTransform(shellX, (x) => Math.min(1, Math.max(0, 1 + x / CENTRE_OFFSET)));
  // Grows from its parked size as it travels, so reversing midway shrinks it back smoothly.
  const travelScale = useTransform(progress, (p) => (usesScale ? PARKED_SCALE + (1 - PARKED_SCALE) * p : 1));
  const scale = useTransform(() => travelScale.get() * pushScale.get());

  const pushed = useRef(false);
  const pushControls = useRef<AnimationPlaybackControls[]>([]);

  const stopPush = () => {
    pushControls.current.forEach((c) => c.stop());
    pushControls.current = [];
  };

  const push = () => {
    stopPush();
    const settle: Transition = {
      type: 'spring',
      stiffness: o.deliverStiffness,
      damping: o.deliverDamping,
      mass: 1,
    };
    const rise: Transition = { duration: PUSH_RISE, ease: EASE_OUT };
    const run = (value: typeof pushX, peak: number, rest: number) => {
      if (peak === rest) return;
      const up = animate(value, peak, rise);
      pushControls.current.push(up);
      up.then(() => {
        // Skip the settle if the transition was reversed during the rise.
        if (!openRef.current) return;
        pushControls.current.push(animate(value, rest, settle));
      });
    };
    run(pushX, usesPosition ? o.position : 0, 0);
    run(pushScale, usesScale ? o.scale : 1, 1);
  };

  // Fire the push once per opening, when Deliver is nearly home.
  useMotionValueEvent(progress, 'change', (p) => {
    if (!openRef.current || pushed.current || !wide || reduceMotion || mode === 'none') return;
    if (p >= PUSH_AT) {
      pushed.current = true;
      push();
    }
  });

  useEffect(() => {
    if (open) {
      setParked(false);
      pushed.current = false;
    } else {
      // Reversing: drop any in-flight push and return to neutral quickly.
      stopPush();
      pushControls.current = [
        animate(pushX, 0, { duration: 0.12, ease: EASE_OUT }),
        animate(pushScale, 1, { duration: 0.12, ease: EASE_OUT }),
      ];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => () => stopPush(), []);

  // Hidden Deliver must not be focusable or announced.
  useEffect(() => {
    shellRef.current?.toggleAttribute('inert', !open);
  }, [open]);

  const lag = tuning.staggered ? tuning.deliverDelay / 1000 : 0;

  // Research: restrained, never overshoots its column.
  const researchTransition: Transition = {
    type: 'spring',
    stiffness: tuning.researchStiffness,
    damping: tuning.researchDamping,
    mass: 1,
    // Opening: Research leads. Closing: Deliver retreats first, Research follows.
    delay: open ? 0 : lag,
  };
  // Deliver's travel is critically damped; its overshoot comes only from the push layer.
  const deliverTransition: Transition = {
    type: 'spring',
    stiffness: o.deliverStiffness,
    damping: 2 * Math.sqrt(o.deliverStiffness),
    mass: 1,
    delay: open ? lag : 0,
  };

  const shellStyle = {
    visibility: wide && !open && parked ? 'hidden' : 'visible',
    display: !wide && !open ? 'none' : undefined,
    '--content-delay': `${tuning.contentDelay}ms`,
    '--content-fade': `${tuning.contentFade}ms`,
  } as CSSProperties;

  return (
    <div
      className={wide ? 'spread is-wide' : 'spread'}
      data-open={open}
      style={
        {
          '--separation': tuning.separation,
        } as CSSProperties
      }
    >
      {research({
        initial: false,
        animate: { x: wide && !open ? CENTRE_OFFSET : 0 },
        transition: researchTransition,
        style: { zIndex: 2 },
      })}

      <motion.div
        ref={shellRef}
        className="deliver-shell"
        data-open={open}
        aria-hidden={!open}
        style={{ ...shellStyle, x: shellX }}
        initial={false}
        animate={
          wide
            ? { x: open ? 0 : -CENTRE_OFFSET, y: open ? 0 : tuning.deliverOffset }
            : { x: 0, y: 0 }
        }
        transition={deliverTransition}
        onAnimationComplete={() => {
          if (!openRef.current) setParked(true);
        }}
      >
        {/* The whole card (surface, shadow and content) pushes as one; nothing inside scales on its own. */}
        <motion.div className="deliver-push" style={{ x: pushX, scale }}>
          <motion.div
            className="deliver-shadow"
            aria-hidden="true"
            initial={false}
            animate={{ opacity: open ? tuning.separation : 0 }}
            transition={{
              duration: open ? 0.3 : 0.15,
              ease: EASE_OUT,
              delay: open ? lag + 0.08 : 0,
            }}
          />
          {deliver}
        </motion.div>
      </motion.div>
    </div>
  );
}
