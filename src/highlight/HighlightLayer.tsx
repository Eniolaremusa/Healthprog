import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { lineRects, type Line } from './geometry';
import { atRest, snap, spring, step, type Spring } from './spring';
import type { HighlightTuning } from '../tuning';

/*
 * Draws the selection highlight behind the text. Geometry always comes from the
 * real selection; only the moving edge of each line is sprung, so the effect is
 * decorative and never changes what is selected.
 */

const RADIUS = 3;
const HANDLE_DOT = 3;
/** New lines grow in over at most this distance instead of sweeping the whole line. */
const GROW_IN = 32;
/** Lines leaving the selection retract on a firmer, non-bouncy spring so they never trail. */
const RETRACT_STIFFNESS_SCALE = 2.5;
const RETRACT_DAMPING = 1;
const SETTLE_STIFFNESS = 300;
const SETTLE_DAMPING = 0.72;
/** Edge velocity (px/s) at which the stretch effect reaches its maximum. */
const STRETCH_VELOCITY = 1600;

type Tracked = {
  line: Line;
  /** Which side is the anchor: true when the selection extends backward. */
  backward: boolean;
  edge: Spring;
  /** Raw (unsmoothed) edge position from the selection. */
  goal: number;
  dying: boolean;
};

type Props = {
  containerRef: RefObject<HTMLElement>;
  range: Range | null;
  backward: boolean;
  dragging: boolean;
  tone: 'pending' | 'active';
  tuning: HighlightTuning;
};

const anchorOf = (t: { line: Line; backward: boolean }) => (t.backward ? t.line.x1 : t.line.x0);
const lineKey = (l: Line, backward: boolean) =>
  `${backward ? 'b' : 'f'}:${Math.round(l.top)}:${Math.round(backward ? l.x1 : l.x0)}`;

function roundedRect(x0: number, y0: number, x1: number, y1: number) {
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0.25 || h <= 0) return '';
  const r = Math.min(RADIUS, w / 2, h / 2);
  return (
    `M${x0 + r},${y0}H${x1 - r}Q${x1},${y0} ${x1},${y0 + r}V${y1 - r}Q${x1},${y1} ${x1 - r},${y1}` +
    `H${x0 + r}Q${x0},${y1} ${x0},${y1 - r}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}Z`
  );
}

function handlePath(x: number, y0: number, y1: number, dotAtTop: boolean) {
  const r = HANDLE_DOT;
  const cy = dotAtTop ? y0 - r : y1 + r;
  return (
    `M${x - 0.75},${y0}H${x + 0.75}V${y1}H${x - 0.75}Z` +
    `M${x - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`
  );
}

export function HighlightLayer({ containerRef, range, backward, dragging, tone, tuning }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const fillRef = useRef<SVGPathElement>(null);
  const startHandleRef = useRef<SVGPathElement>(null);
  const endHandleRef = useRef<SVGPathElement>(null);

  const latest = useRef({ range, backward, tuning, dragging });
  latest.current = { range, backward, tuning, dragging };

  const sim = useRef({
    tracked: new Map<string, Tracked>(),
    order: [] as string[],
    lift: spring(0),
    raf: 0,
    last: 0,
    reduced: false,
  });

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => (sim.current.reduced = mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const draw = () => {
    const s = sim.current;
    const { elasticity } = latest.current.tuning;
    const lift = s.lift.x;
    const live: Line[] = [];
    let d = '';

    // Dying lines first so live lines paint over them.
    const keys = [...[...s.tracked.keys()].filter((k) => !s.order.includes(k)), ...s.order];
    for (const key of keys) {
      const t = s.tracked.get(key);
      if (!t) continue;
      const anchor = anchorOf(t);
      // A fast-moving edge thins slightly, as if the surface is being stretched.
      const stretch = s.reduced ? 0 : Math.min(Math.abs(t.edge.v) / STRETCH_VELOCITY, 1) * elasticity * 1.5;
      const x0 = Math.min(anchor, t.edge.x) - lift;
      const x1 = Math.max(anchor, t.edge.x) + lift;
      const top = t.line.top - lift + stretch;
      const bottom = t.line.bottom + lift - stretch;
      d += roundedRect(x0, top, x1, bottom);
      if (!t.dying) live.push({ x0, x1, top, bottom });
    }

    fillRef.current?.setAttribute('d', d);
    const first = live[0];
    const last = live[live.length - 1];
    startHandleRef.current?.setAttribute('d', first ? handlePath(first.x0, first.top, first.bottom, true) : '');
    endHandleRef.current?.setAttribute('d', last ? handlePath(last.x1, last.top, last.bottom, false) : '');
    // Set imperatively (not via className) so React re-renders don't reset it.
    if (svgRef.current) svgRef.current.dataset.empty = String(live.length === 0);
  };

  const tick = (now: number) => {
    const s = sim.current;
    const { stiffness, damping, smoothing, settleSpeed } = latest.current.tuning;
    const dt = Math.min((now - s.last) / 1000, 1 / 30);
    s.last = now;
    const follow = smoothing <= 0 ? 1 : 1 - Math.exp(-dt / (smoothing * 0.08));
    let moving = false;

    for (const [key, t] of s.tracked) {
      if (t.dying) {
        step(t.edge, dt, stiffness * RETRACT_STIFFNESS_SCALE, RETRACT_DAMPING);
        if (Math.abs(t.edge.x - anchorOf(t)) < 1) s.tracked.delete(key);
        else moving = true;
        continue;
      }
      t.edge.target += (t.goal - t.edge.target) * follow;
      if (Math.abs(t.goal - t.edge.target) < 0.05) t.edge.target = t.goal;
      step(t.edge, dt, stiffness, damping);
      if (t.edge.target === t.goal && atRest(t.edge)) snap(t.edge);
      else moving = true;
    }

    step(s.lift, dt, SETTLE_STIFFNESS * settleSpeed * settleSpeed, SETTLE_DAMPING);
    if (atRest(s.lift)) snap(s.lift);
    else moving = true;

    draw();
    s.raf = moving ? requestAnimationFrame(tick) : 0;
  };

  const settleInstantly = () => {
    const s = sim.current;
    for (const [key, t] of s.tracked) {
      if (t.dying) s.tracked.delete(key);
      else {
        t.edge.target = t.goal;
        snap(t.edge);
      }
    }
    snap(s.lift);
    draw();
  };

  const kick = () => {
    const s = sim.current;
    if (s.reduced) return settleInstantly();
    if (!s.raf) {
      s.last = performance.now();
      s.raf = requestAnimationFrame(tick);
    }
  };

  /** Re-measure the selection and retarget springs. `instant` skips motion (resize, fonts). */
  const sync = (instant: boolean) => {
    const s = sim.current;
    const { range, backward } = latest.current;
    const container = containerRef.current;
    const lines = range && container ? lineRects(range, container) : [];

    const seen = new Set<string>();
    s.order = [];
    for (const line of lines) {
      const key = lineKey(line, backward);
      seen.add(key);
      s.order.push(key);
      const goal = backward ? line.x0 : line.x1;
      const existing = s.tracked.get(key);
      if (existing && !existing.dying) {
        existing.line = line;
        existing.goal = goal;
      } else if (existing) {
        // A retracting line came back: keep its current position and resume following.
        existing.line = line;
        existing.goal = goal;
        existing.edge.target = existing.edge.x;
        existing.dying = false;
      } else {
        const anchor = backward ? line.x1 : line.x0;
        const from = goal + Math.sign(anchor - goal) * Math.min(Math.abs(anchor - goal), GROW_IN);
        const edge = spring(from);
        s.tracked.set(key, { line, backward, edge, goal, dying: false });
      }
    }
    for (const [key, t] of s.tracked) {
      if (seen.has(key) || t.dying) continue;
      t.dying = true;
      t.edge.target = anchorOf(t);
    }

    if (instant) return settleInstantly();
    kick();
  };

  // Retarget on every selection change.
  useLayoutEffect(() => {
    sync(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, backward]);

  // Lift while dragging; one soft settle on release.
  useEffect(() => {
    const s = sim.current;
    s.lift.target = dragging ? tuning.elasticity * 1.5 : 0;
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, tuning.elasticity]);

  // Layout changes (fonts, resize) re-measure without animating.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) first = false;
      else sync(true);
    });
    ro.observe(container);
    document.fonts?.ready.then(() => sync(true));
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      cancelAnimationFrame(sim.current.raf);
      sim.current.raf = 0;
    },
    [],
  );

  return (
    <svg
      ref={svgRef}
      className={`highlight-layer tone-${tone}`}
      data-empty="true"
      aria-hidden="true"
      data-highlight-ignore
    >
      <path ref={fillRef} className="highlight-fill" />
      <path ref={startHandleRef} className="highlight-handle" />
      <path ref={endHandleRef} className="highlight-handle" />
    </svg>
  );
}
