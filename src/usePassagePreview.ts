import { useEffect, useRef, useState } from 'react';
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react';
import type { VisualizationTriggerTuning } from './tuning';

/*
 * Version B's hover preview: draws a passage through the normal highlight layer as if it
 * were being selected, without touching the real selection.
 *
 * - Sweep: the range grows character by character from the passage start (and retracts
 *   back on leave), so the highlight layer's own springs make it read as a drag-select.
 * - Fade: the whole passage appears at once while the layer's opacity fades in/out.
 *
 * Progress is a motion value, so reversing mid-way continues from where it is.
 */

/** A gentle standard curve: the sweep starts promptly and lands softly. */
const SWEEP_EASE = [0.4, 0, 0.2, 1] as const;
/** Leaving responds at once: the retract starts fast and eases out. */
const RETRACT_EASE = [0.23, 1, 0.32, 1] as const;
/** Layer fade used outside of a fade preview (matches the layer's own CSS default). */
const DEFAULT_FADE_MS = 120;
/** After a sweep retracts, the layer's springs trail the range briefly; let them land. */
const RETRACT_SETTLE_MS = 160;

type Target = { body: HTMLElement; nodes: Text[]; length: number };

function targetFor(body: HTMLElement): Target {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let length = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text);
    length += (n as Text).length;
  }
  return { body, nodes, length };
}

/** Range covering the first `chars` characters of the passage. */
function rangeTo(t: Target, chars: number) {
  if (chars <= 0 || !t.nodes.length) return null;
  const r = document.createRange();
  r.setStart(t.nodes[0], 0);
  let left = chars;
  for (const n of t.nodes) {
    if (left <= n.length) {
      r.setEnd(n, left);
      return r;
    }
    left -= n.length;
  }
  r.setEnd(t.nodes[t.nodes.length - 1], t.nodes[t.nodes.length - 1].length);
  return r;
}

export function usePassagePreview(tuning: VisualizationTriggerTuning) {
  const reduced = useReducedMotion();
  const [range, setRange] = useState<Range | null>(null);
  /** True while the sweep is growing: the layer treats it like an active drag. */
  const [sweeping, setSweeping] = useState(false);
  const [fade, setFade] = useState({ opacity: 1, ms: DEFAULT_FADE_MS });

  const progress = useMotionValue(0);
  const target = useRef<Target | null>(null);
  const chars = useRef(0);
  /** While retracting, keep one character so the layer animates out instead of vanishing. */
  const retracting = useRef(false);
  const anim = useRef<ReturnType<typeof animate> | null>(null);
  const delayTimer = useRef(0);
  const fadeTimer = useRef(0);
  const latest = useRef({ tuning, reduced });
  latest.current = { tuning, reduced };

  const isSweep = () => latest.current.tuning.animation === 'sweep' && !latest.current.reduced;

  // Sweep: re-slice the range only when the character count actually changes.
  useMotionValueEvent(progress, 'change', (p) => {
    const t = target.current;
    if (!t || !isSweep()) return;
    const next = Math.max(retracting.current ? 1 : 0, Math.round(t.length * p));
    if (next === chars.current) return;
    chars.current = next;
    setRange(rangeTo(t, next));
  });

  const stopTimers = () => {
    window.clearTimeout(delayTimer.current);
    window.clearTimeout(fadeTimer.current);
    delayTimer.current = 0;
    fadeTimer.current = 0;
  };

  const stopAnim = () => {
    anim.current?.stop();
    anim.current = null;
  };

  /** Drop the preview immediately (the real selection or visualized passage takes over). */
  const clear = () => {
    stopTimers();
    stopAnim();
    retracting.current = false;
    target.current = null;
    chars.current = 0;
    progress.jump(0);
    setRange(null);
    setSweeping(false);
    setFade({ opacity: 1, ms: DEFAULT_FADE_MS });
  };

  const reveal = () => {
    const t = target.current;
    if (!t) return;
    const { revealDuration } = latest.current.tuning;
    stopAnim();
    window.clearTimeout(fadeTimer.current);
    retracting.current = false;
    if (isSweep()) {
      setFade({ opacity: 1, ms: DEFAULT_FADE_MS });
      setSweeping(true);
      const remaining = 1 - progress.get();
      const run = animate(progress, 1, {
        duration: (revealDuration / 1000) * remaining,
        ease: SWEEP_EASE,
      });
      anim.current = run;
      run.then(() => {
        if (anim.current === run) setSweeping(false);
      });
    } else {
      progress.jump(1);
      chars.current = t.length;
      setRange(rangeTo(t, t.length));
      setFade({ opacity: 1, ms: latest.current.reduced ? 0 : revealDuration });
    }
  };

  /** Hover or keyboard focus on a marker: preview its passage after the hover delay. */
  const start = (body: HTMLElement) => {
    window.clearTimeout(delayTimer.current);
    const same = target.current?.body === body;
    // Coming back to a passage that is still on screen reverses at once, no delay.
    if (same && (progress.get() > 0 || chars.current > 0)) return reveal();
    if (!same) {
      stopAnim();
      window.clearTimeout(fadeTimer.current);
      chars.current = 0;
      progress.jump(0);
      setRange(null);
      target.current = targetFor(body);
    }
    delayTimer.current = window.setTimeout(reveal, latest.current.tuning.hoverDelay);
  };

  /** Pointer left / focus moved away: return the text to normal. */
  const end = () => {
    window.clearTimeout(delayTimer.current);
    const t = target.current;
    if (!t) return;
    const { removalDuration } = latest.current.tuning;
    stopAnim();
    setSweeping(false);
    if (latest.current.reduced) return clear();
    if (isSweep()) {
      retracting.current = true;
      const run = animate(progress, 0, {
        duration: (removalDuration / 1000) * progress.get(),
        ease: RETRACT_EASE,
      });
      anim.current = run;
      run.then(() => {
        if (anim.current !== run) return; // interrupted by a new hover
        window.clearTimeout(fadeTimer.current);
        fadeTimer.current = window.setTimeout(clear, RETRACT_SETTLE_MS);
      });
    } else {
      setFade({ opacity: 0, ms: removalDuration });
      window.clearTimeout(fadeTimer.current);
      fadeTimer.current = window.setTimeout(clear, removalDuration);
    }
  };

  /** Remove a passage that is already fully shown (e.g. after closing Deliver). */
  const dismiss = (body: HTMLElement) => {
    clear();
    target.current = targetFor(body);
    progress.jump(1);
    chars.current = target.current.length;
    setRange(rangeTo(target.current, target.current.length));
    end();
  };

  useEffect(() => () => {
    stopTimers();
    stopAnim();
  }, []);

  return { range, sweeping, fade, start, end, clear, dismiss };
}
