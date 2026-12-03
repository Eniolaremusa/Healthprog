import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { TICK_COUNT, TICK_PITCH, type Stage } from './progression';
import { resolveMode, useScrubDialTuning } from './scrubDialTuning';
import { LiverMorph, type LiverMorphHandle } from './liver/LiverMorph';
import { useLiverTuning } from './liver/liverTuning';

/** Dial position (strokes) → continuous disease progress 0–4, linear between checkpoints. */
function progressAt(checkpoints: number[], pos: number) {
  for (let i = 0; i < checkpoints.length - 1; i++) {
    const a = checkpoints[i];
    const b = checkpoints[i + 1];
    if (pos <= b || i === checkpoints.length - 2) return i + Math.max(0, Math.min(1, (pos - a) / (b - a)));
  }
  return 0;
}

/** Stage nearest the dial: what the caption and screen readers report. */
const nearestStage = (checkpoints: number[], pos: number) => Math.round(progressAt(checkpoints, pos));

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clampTick = (t: number) => clamp(t, 0, TICK_COUNT - 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Rendered width of the track: 47 strokes, 2px wide, 8px apart. */
const STROKE_WIDTH = 2;
const TRACK_WIDTH = TICK_COUNT * STROKE_WIDTH + (TICK_COUNT - 1) * (TICK_PITCH - STROKE_WIDTH);

/** Input speeds (strokes/s). Below DWELL the magnet settles into the notch; above OFF it lets go. */
const DWELL_SPEED = 4;
const ENGAGE_SPEED = 12;
const MAGNET_FULL_SPEED = 14;
const MAGNET_OFF_SPEED = 40;

/** Pointer movement (strokes) smaller than this while holding doesn't restart the hold timer. */
const HOLD_JITTER = 0.3;
/** A press released within this time without moving is a tap: it goes straight to a stage. */
const TAP_MS = 150;
/** Before a hold auto-finishes, the target checkpoint previews the snap for this long. */
const ANTICIPATE_MS = 400;
/** The caption only changes when the dial moves slower than this (strokes/s) or clicks in. */
const CAPTION_SPEED = 8;
/** Screen readers hear the stage once it has been shown this long. */
const ANNOUNCE_DELAY = 300;

const TICK = 'rgb(238 236 234)';
const TICK_MAJOR = 'rgb(152 147 142)';
const ACCENT = 'rgb(85 27 200)';
/** Blend in CSS so the gray can be any colour format the DialKit picker produces. */
const mix = (base: string, over: string, t: number) =>
  t <= 0 ? base : `color-mix(in srgb, ${over} ${(Math.min(1, t) * 100).toFixed(1)}%, ${base})`;

/** The click's recoil pulse relative to the expansion spring (stiffer, less damped). */
const PULSE_STIFFNESS = 2.2 / 1.3;
const PULSE_DAMPING = 0.42 / 0.69;
/** Dial speed (strokes/s) at which the liver's lean reaches ~76% of its intensity. */
const LEAN_SPEED = 12;

/* ---------- Springs with mass (local so tuning can drive every parameter live) ---------- */

type Spring = { x: number; v: number; target: number };
const spring = (x: number): Spring => ({ x, v: 0, target: x });

function step(s: Spring, dt: number, k: number, zeta: number, mass: number) {
  const c = 2 * zeta * Math.sqrt(k * mass);
  const n = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    const a = (-k * (s.x - s.target) - c * s.v) / mass;
    s.v += a * h;
    s.x += s.v * h;
  }
}
const atRest = (s: Spring, eps = 0.002) => Math.abs(s.x - s.target) < eps && Math.abs(s.v) < eps * 10;
const snap = (s: Spring) => {
  s.x = s.target;
  s.v = 0;
};

/**
 * Magnetic detent around a checkpoint: maps the pointer's offset to the dial's offset.
 * Flat at the centre (the dial holds in the notch), slope 1 at the edge of the field (no
 * jump on entry or exit) and monotonic, so the dial never moves against the pointer.
 */
function detent(d: number, radius: number) {
  const t = Math.abs(d) / radius;
  if (t >= 1) return d;
  return Math.sign(d) * radius * t * t * t * (3 - 2 * t);
}

export function VisualizationPanel({
  title,
  stages,
  initialStage = 0,
}: {
  title: string;
  stages: Stage[];
  initialStage?: number;
}) {
  const tuning = useScrubDialTuning();
  const liverTuning = useLiverTuning();
  const liverRef = useRef<LiverMorphHandle>(null);
  const startTick = stages[initialStage]?.tick ?? 0;
  const checkpoints = stages.map((s) => s.tick);

  const [stageIndex, setStageIndex] = useState(nearestStage(checkpoints, startTick));
  const [announced, setAnnounced] = useState('');
  /** Index of the checkpoint that is clicked in, or -1 between checkpoints. */
  const [engaged, setEngaged] = useState<number>(initialStage);

  const trackRef = useRef<HTMLDivElement>(null);
  const strokeRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // Motion state lives outside React: the frame loop never re-renders, and changing
  // tuning or mode never resets position or the engaged checkpoint.
  const m = useRef({
    tuning,
    checkpoints,
    raw: startTick, // where the pointer / keys put the dial
    lastRaw: startTick,
    speed: 0, // smoothed input speed, strokes/s
    pos: spring(startTick), // the dial's virtual scrub position (nothing moves along the track)
    offset: spring(0), // magnetic offset from the finger while dragging: the only sprung part
    dragging: false,
    tracking: false, // following the finger directly (offset rebased from the dial)
    press: null as null | { at: number; timer: number }, // a press not yet known to be a drag
    pulse: checkpoints.map(() => spring(0)), // click overshoot-and-recoil per checkpoint
    pulsed: checkpoints.map(() => false), // this engagement has clicked
    holdStart: 0,
    heldFinish: false, // a held pause auto-finished; the finger and dial have parted
    anticipateTimer: 0,
    anticipation: { index: -1, amount: 0 },
    wave: Array.from({ length: TICK_COUNT }, (_, i) => spring(i === startTick ? 1 : 0)),
    engage: checkpoints.map((_, i) => spring(i === initialStage ? 1 : 0)),
    engaged: initialStage as number,
    stageIndex: nearestStage(checkpoints, startTick), // stage the caption is showing
    holdTimer: 0, // fires auto-finish after the user pauses while holding
    holdAnchor: startTick, // pointer position the hold timer was last started from
    samples: [] as { t: number; x: number }[], // recent pointer positions, for release velocity
    gliding: false, // auto-finishing into a notch after release
    frame: 0,
    last: 0,
    reduced: false,
    liverTuning,
    lean: spring(0), // organic motion of the liver: -1…1 carry toward the scrub direction
    swing: spring(0), // the liver's swing about its top edge, trailing the carry
  });
  m.current.tuning = tuning;
  m.current.liverTuning = liverTuning;
  // Dev only: expose the live motion state for recording and auditing the interaction.
  if (import.meta.env.DEV) (window as unknown as { __dial?: unknown }).__dial = m.current;
  m.current.checkpoints = checkpoints;

  /** Write every stroke's height, thickness and colour straight to the DOM. */
  const render = useCallback(() => {
    const s = m.current;
    const t = s.tuning;
    const mode = resolveMode(t);
    const { inactiveHeight, activeHeight, thickness, colorTransition } = t.stroke;
    const thick = thickness / STROKE_WIDTH;

    // The liver follows the dial's position exactly, with no easing of its own.
    liverRef.current?.setProgress(progressAt(s.checkpoints, s.pos.x));

    s.wave.forEach((w, i) => {
      const el = strokeRefs.current[i];
      if (!el) return;
      const cpIndex = s.checkpoints.indexOf(i);
      const isMajor = cpIndex !== -1;
      const lift = Math.max(0, w.x);

      // Wave: height and darkness follow this stroke's own sprung share of the swell.
      let height = inactiveHeight + t.wave.amplitude * w.x;
      let color = mix(isMajor ? TICK_MAJOR : TICK, 'var(--dial-gray)', clamp(lift * colorTransition, 0, 1));
      let scaleX = lerp(1, thick, clamp(lift, 0, 1) ** 2);

      if (isMajor) {
        // Approach: the checkpoint swells as the scrub position nears its notch.
        const near = clamp(1 - Math.abs(s.pos.x - i) / mode.radius, 0, 1);
        height *= lerp(1, mode.expansion, near * near);

        // Hold anticipation: the checkpoint a held pause will finish to leans in first.
        const ant = s.anticipation;
        if (ant.index === cpIndex && ant.amount > 0) {
          const a = ant.amount * ant.amount;
          height *= 1 + 0.2 * a;
          color = mix(color, ACCENT, 0.45 * a);
        }

        // Click: the engage spring carries it to full height and pink, then the pulse gives
        // the whole stroke a visible overshoot and quick recoil.
        const e = s.engage[cpIndex].x;
        const pulse = s.pulse[cpIndex].x;
        height = lerp(height, activeHeight, e) * (1 + pulse);
        color = mix(color, ACCENT, clamp(e, 0, 1));
        scaleX = lerp(scaleX, thick, clamp(e, 0, 1)) * (1 + pulse * 0.8);
      }

      // Transform only: no layout per frame. Strokes are inactiveHeight tall, grown from the base.
      el.style.transform = `scaleX(${scaleX.toFixed(3)}) scaleY(${(Math.max(2, height) / inactiveHeight).toFixed(4)})`;
      el.style.backgroundColor = color;
    });
  }, []);

  const frame = useCallback(
    (now: number) => {
      const s = m.current;
      const t = s.tuning;
      const mode = resolveMode(t);
      const cps = s.checkpoints;
      // rAF time can precede the time the loop was kicked: never step by ≤ 0.
      const dt = clamp((now - s.last) / 1000, 1 / 240, 0.05);
      s.last = now;

      // Input speed, smoothed; it decays by itself when the pointer stops.
      const inst = Math.abs(s.raw - s.lastRaw) / dt;
      s.lastRaw = s.raw;
      s.speed += (inst - s.speed) * Math.min(1, dt * 18);

      // Magnetism: only the nearest checkpoint pulls, only inside its radius, and less the
      // faster the user moves, so quick passes run straight through.
      let near = 0;
      cps.forEach((c, i) => {
        if (Math.abs(s.raw - c) < Math.abs(s.raw - cps[near])) near = i;
      });
      const cp = cps[near];
      const d = s.raw - cp;
      const speedGate = clamp(1 - (s.speed - MAGNET_FULL_SPEED) / (MAGNET_OFF_SPEED - MAGNET_FULL_SPEED), 0, 1);
      let target = s.raw + mode.strength * speedGate * (detent(d, mode.radius) - d);
      // Dwell: when the user slows inside the field, the notch draws the dial the rest of the way.
      if (mode.dwellSnap && Math.abs(d) < mode.radius) {
        const dwell = clamp(1 - s.speed / DWELL_SPEED, 0, 1) * mode.strength;
        target = lerp(target, cp, dwell);
      }
      s.pos.target = clampTick(target);

      // Engage once the dial has arrived and the user has slowed; release with hysteresis.
      const { activation, release } = t.magnetism;
      let engaged = s.engaged;
      if (engaged === -1) {
        if (Math.abs(s.pos.x - cp) < activation && s.speed < ENGAGE_SPEED) engaged = near;
      } else if (
        Math.abs(s.pos.x - cps[engaged]) > Math.max(release, activation + 0.05) ||
        s.speed > MAGNET_OFF_SPEED
      ) {
        engaged = -1;
      }
      if (engaged !== s.engaged) {
        s.engaged = engaged;
        setEngaged(engaged);
        s.pulsed.fill(false);
      }
      s.engage.forEach((e, i) => (e.target = i === engaged ? 1 : 0));

      const { stiffness, damping, mass } = t.spring;
      const posK = stiffness * 1.6;
      const posZeta = Math.max(damping, 0.9);
      if (s.reduced) {
        snap(s.pos);
      } else if (s.gliding) {
        const f = t.autoFinish;
        step(s.pos, dt, f.settleStiffness, f.settleDamping, mass);
        if (atRest(s.pos)) s.gliding = false;
      } else if (s.dragging && !s.press) {
        // Direct manipulation: the dial is at the finger plus a sprung offset. The offset
        // holds the magnetic pull, and any gap left when tracking starts (a press away from
        // the dial, or moving on after a glide) — so the dial flies over and then follows the
        // finger exactly, converging however fast the finger moves, and never teleports.
        if (!s.tracking) {
          s.tracking = true;
          s.offset.x = s.pos.x - s.raw;
          s.offset.v = s.pos.v;
        }
        s.offset.target = s.pos.target - s.raw;
        step(s.offset, dt, posK, posZeta, mass);
        const x = clampTick(s.raw + s.offset.x);
        s.pos.v = (x - s.pos.x) / dt;
        s.pos.x = x;
      } else {
        step(s.pos, dt, posK, posZeta, mass);
      }

      // Wave: a gaussian around the dial, chased by each stroke's own spring. The strokes
      // stiffen with speed, and the gaussian leads by exactly the lag those springs add
      // (2ζ·√(m/k)·v), so at speed the swell stays centred and tall instead of smearing;
      // follow-through remains when the dial stops.
      const follow = t.wave.followThrough;
      const v = s.reduced ? 0 : s.pos.v;
      const waveK = stiffness * lerp(1.4, 0.45, follow) * Math.min(4, 1 + Math.abs(v) / 25);
      const waveZeta = lerp(Math.max(damping, 1), Math.max(0.55, damping * 0.75), follow);
      const centre = s.pos.x + v * 2 * waveZeta * Math.sqrt(mass / waveK);
      const sigma2 = 2 * t.wave.falloff * t.wave.falloff;
      s.wave.forEach((w, i) => {
        const dist = Math.abs(i - centre);
        w.target = dist > t.wave.influenceRadius ? 0 : Math.exp(-(dist * dist) / sigma2);
      });

      if (s.reduced) {
        s.wave.forEach(snap);
        s.engage.forEach(snap);
        s.pulse.forEach(snap);
      } else {
        s.wave.forEach((w) => step(w, dt, waveK, waveZeta, mass));
        // Tactile click: once the stroke has nearly reached full height, kick its pulse so the
        // whole stroke overshoots and recoils (a pulse at the start would be spent mid-rise).
        // Checkpoint Animation: expansionStiffness and expansionDamping drive the expansion
        // spring; the recoil pulse is stiffer and less damped in fixed proportion to them.
        const { expansionStiffness } = t.checkpointAnimation;
        if (engaged !== -1 && !s.pulsed[engaged] && s.engage[engaged].x > 0.85) {
          s.pulsed[engaged] = true;
          s.pulse[engaged].v += 14 * mode.bounce;
        }
        s.pulse.forEach((p) => step(p, dt, expansionStiffness * PULSE_STIFFNESS, mode.expansionDamping * PULSE_DAMPING, mass));
        // Click: an underdamped spring for a small overshoot and quick recoil on the way in;
        // leaving uses the plain damping so the stroke relaxes without bouncing.
        s.engage.forEach((e) =>
          step(
            e,
            dt,
            expansionStiffness,
            e.target === 1 ? mode.expansionDamping : Math.max(damping, 0.9),
            mass,
          ),
        );
      }

      // Organic motion, as a weighted object hung from its top edge. The carry follows the
      // dial's speed (saturating) on a soft spring; the swing chases the carry on a slower,
      // slightly underdamped one, so the lower body trails behind when scrubbing starts and
      // eases once past rest when it stops (overlapping action) rather than moving in
      // lockstep. Velocity-driven: continuous, reversible, still when the dial is still.
      const om = s.liverTuning.organicMotion;
      s.lean.target = om.motionEnabled && !s.reduced ? Math.tanh(s.pos.v / LEAN_SPEED) : 0;
      s.swing.target = s.lean.x;
      if (s.reduced) {
        snap(s.lean);
        snap(s.swing);
      } else {
        const ft = om.swingFollowThrough;
        step(s.lean, dt, om.responsiveness, om.settlingDamping, 1);
        step(s.swing, dt, om.responsiveness * lerp(1.6, 0.45, ft), lerp(1, 0.62, ft), 1);
      }
      liverRef.current?.setMotion(s.lean.x * om.carryDistance, s.swing.x * om.swingAngle);

      // Caption: the nearest stage (matching the liver, which is continuous), changed only
      // when the dial is slow or clicked in, so fast scrubbing doesn't flicker the text.
      const idx = engaged !== -1 ? engaged : nearestStage(cps, s.pos.x);
      const slow = Math.abs(s.pos.v) < CAPTION_SPEED && s.speed < CAPTION_SPEED;
      if (idx !== s.stageIndex && (slow || engaged !== -1)) {
        s.stageIndex = idx;
        setStageIndex(idx);
      }

      // Hold anticipation: ramps over the last ANTICIPATE_MS before a hold auto-finishes.
      const holdAt = s.holdStart + t.autoFinish.holdDelay;
      const anticipating = s.holdTimer !== 0 && s.dragging && engaged === -1 && now >= holdAt - ANTICIPATE_MS;
      s.anticipation.index = anticipating ? cps.indexOf(nearestCheckpoint(s.raw, 0)) : -1;
      s.anticipation.amount = anticipating ? clamp(1 - (holdAt - now) / ANTICIPATE_MS, 0, 1) : 0;

      render();

      const settled =
        !anticipating &&
        atRest(s.pos) &&
        atRest(s.offset) &&
        atRest(s.lean, 0.001) &&
        atRest(s.swing, 0.001) &&
        s.speed < 0.05 &&
        s.wave.every((w) => atRest(w)) &&
        s.engage.every((e) => atRest(e)) &&
        s.pulse.every((p) => atRest(p));
      s.frame = settled ? 0 : requestAnimationFrame(frame);
    },
    [stages, render],
  );

  const kick = useCallback(() => {
    const s = m.current;
    if (s.frame) return;
    s.last = performance.now();
    s.frame = requestAnimationFrame(frame);
  }, [frame]);

  // Any tuning change applies live: re-run the loop from the current state.
  useEffect(() => {
    render();
    kick();
  }, [tuning, liverTuning.organicMotion, render, kick]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => (m.current.reduced = mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => {
      mq.removeEventListener('change', update);
      cancelAnimationFrame(m.current.frame);
      window.clearTimeout(m.current.holdTimer);
      m.current.frame = 0;
    };
  }, []);

  /** Move the input without counting it as fast scrubbing (clicks, keys). */
  const jumpTo = (to: number) => {
    const s = m.current;
    s.gliding = false;
    s.raw = clampTick(to);
    s.lastRaw = s.raw;
    s.speed = 0;
    kick();
  };

  const clearHoldTimer = () => {
    window.clearTimeout(m.current.holdTimer);
    window.clearTimeout(m.current.anticipateTimer);
    m.current.holdTimer = 0;
    m.current.anticipateTimer = 0;
  };

  /**
   * Holding still between checkpoints: after the hold delay, finish to the nearest one.
   * Real movement restarts the countdown; jitter under HOLD_JITTER doesn't.
   */
  const armHoldTimer = (at: number) => {
    const s = m.current;
    clearHoldTimer();
    s.holdAnchor = at;
    const f = s.tuning.autoFinish;
    if (!f.enabled) return;
    s.holdStart = performance.now();
    // Wake the loop for the anticipation preview (it may be idle while the finger is still).
    s.anticipateTimer = window.setTimeout(kick, Math.max(0, f.holdDelay - ANTICIPATE_MS));
    s.holdTimer = window.setTimeout(() => {
      s.holdTimer = 0;
      if (s.engaged !== -1) return; // already clicked into a checkpoint
      s.heldFinish = true;
      glideTo(nearestCheckpoint(s.raw, 0));
    }, f.holdDelay);
  };

  const dragTo = (to: number) => {
    const s = m.current;
    if (s.press) {
      if (Math.abs(to - s.press.at) <= HOLD_JITTER) return; // still might be a tap
      commitPress();
    }
    if (s.gliding || s.heldFinish) {
      // Moving again after a glide or hold-finish: the dial flies back to the finger
      // on its spring (never teleports), then tracks it directly.
      s.gliding = false;
      s.tracking = false;
      s.heldFinish = false;
    }
    if (Math.abs(to - s.holdAnchor) > HOLD_JITTER) armHoldTimer(to);
    else if (s.raw !== s.holdAnchor && !s.holdTimer) return; // finished on hold; ignore jitter
    s.raw = clampTick(to);
    const now = performance.now();
    s.samples.push({ t: now, x: s.raw });
    while (s.samples.length > 2 && now - s.samples[0].t > 100) s.samples.shift();
    kick();
  };

  /** Pointer velocity at release, strokes/s. Zero if the pointer had already stopped. */
  const releaseVelocity = () => {
    const { samples } = m.current;
    const now = performance.now();
    const last = samples[samples.length - 1];
    if (!last || now - last.t > 60) return 0;
    const first = samples.find((p) => last.t - p.t <= 80) ?? samples[0];
    const dt = (last.t - first.t) / 1000;
    return dt > 0 ? (last.x - first.x) / dt : 0;
  };

  /**
   * Release: project where friction would bring the dial to rest, then glide into the
   * checkpoint nearest that point, carrying the flick's velocity into the spring.
   */
  const nearestCheckpoint = (at: number, dir: number) =>
    checkpoints.reduce((a, b) => {
      const da = Math.abs(a - at);
      const db = Math.abs(b - at);
      if (Math.abs(da - db) < 1e-6) return dir > 0 ? Math.max(a, b) : dir < 0 ? Math.min(a, b) : a;
      return db < da ? b : a;
    });

  const finish = () => {
    const s = m.current;
    const f = s.tuning.autoFinish;
    clearHoldTimer();
    s.samples = [];
    if (!f.enabled) return;
    const vel = releaseVelocity() * f.force;
    const glide = (vel / 1000) * (f.friction / (1 - f.friction));
    // Project from the finger, not the sprung dial, so the finish starts from where it was let go.
    glideTo(nearestCheckpoint(clampTick(s.raw + glide), Math.sign(vel)));
  };

  /**
   * Carry the dial into a notch on the settle spring. It keeps the dial's own velocity
   * (which, while tracking, is the finger's), so the hand-off has no kink.
   */
  const glideTo = (target: number) => {
    const s = m.current;
    if (Math.abs(target - s.pos.x) < 0.01 && Math.abs(s.pos.v) < 0.5) return;
    s.raw = target;
    s.lastRaw = target;
    s.speed = 0;
    s.gliding = true;
    s.tracking = false;
    kick();
  };

  /** A press becomes a drag: the dial goes to the finger and follows it. */
  const commitPress = () => {
    const s = m.current;
    if (!s.press) return;
    window.clearTimeout(s.press.timer);
    const at = s.press.at;
    s.press = null;
    s.tracking = false; // fly to the finger first, then track
    jumpTo(at);
  };

  const tickFromPointer = (clientX: number) => {
    const rect = trackRef.current!.getBoundingClientRect();
    return (clientX - rect.left - STROKE_WIDTH / 2) / TICK_PITCH;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const s = m.current;
    const at = tickFromPointer(e.clientX);
    s.samples = [];
    s.dragging = true;
    s.tracking = false;
    s.gliding = false;
    s.heldFinish = false;
    // Wait briefly to tell a tap from a drag, so a tap doesn't fly to the press point first.
    s.press = { at, timer: window.setTimeout(commitPress, TAP_MS) };
    armHoldTimer(at);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s = m.current;
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return clearHoldTimer();
    e.currentTarget.releasePointerCapture(e.pointerId);
    s.dragging = false;
    s.tracking = false;
    if (s.press) {
      // Tap: straight to the nearest stage, ties broken toward the direction of travel.
      window.clearTimeout(s.press.timer);
      const at = s.press.at;
      s.press = null;
      clearHoldTimer();
      if (!s.tuning.autoFinish.enabled) return jumpTo(at);
      glideTo(nearestCheckpoint(at, Math.sign(at - s.pos.x)));
      return;
    }
    finish();
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) dragTo(tickFromPointer(e.clientX));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Step from where the dial is heading, so repeated presses chain cleanly.
    const at = m.current.raw;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      jumpTo(checkpoints.find((c) => c > at + 0.01) ?? TICK_COUNT - 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      jumpTo([...checkpoints].reverse().find((c) => c < at - 0.01) ?? 0);
    } else if (e.key === 'Home') jumpTo(0);
    else if (e.key === 'End') jumpTo(TICK_COUNT - 1);
    else return;
    e.preventDefault();
  };

  const stage = stages[stageIndex];

  // Screen readers hear the stage once it has settled, not every swap while scrubbing.
  useEffect(() => {
    const h = window.setTimeout(() => setAnnounced(`${stage.label}. ${stage.caption}`), ANNOUNCE_DELAY);
    return () => window.clearTimeout(h);
  }, [stage]);
  const majorTicks = new Set(checkpoints);
  const trackVars = {
    '--active-h': `${tuning.stroke.activeHeight}px`,
    '--inactive-h': `${tuning.stroke.inactiveHeight}px`,
    '--label-duration': `${tuning.checkpointAnimation.labelDuration}ms`,
    '--label-scale': tuning.checkpointAnimation.labelScale,
    '--dial-gray': tuning.stroke.gray,
  } as CSSProperties;

  return (
    <aside className="viz-panel" aria-label={`${title} visualization`}>
      <h2 className="viz-title">{title}</h2>

      <div className="viz-figure">
        <LiverMorph
          ref={liverRef}
          tuning={liverTuning}
          label={`${stage.label} liver`}
          progress={progressAt(checkpoints, startTick)}
        />
      </div>
      <p className="viz-caption">{stage.caption}</p>
      <span className="visually-hidden" aria-live="polite">
        {announced}
      </span>

      <div
        ref={trackRef}
        className="scrubber"
        style={trackVars}
        role="slider"
        tabIndex={0}
        aria-label="Disease stage"
        aria-valuemin={0}
        aria-valuemax={TICK_COUNT - 1}
        aria-valuenow={stage.tick}
        aria-valuetext={stage.label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        {Array.from({ length: TICK_COUNT }, (_, i) => (
          <span
            key={i}
            ref={(el) => (strokeRefs.current[i] = el)}
            className={majorTicks.has(i) ? 'tick is-major' : 'tick'}
          />
        ))}

        {/* One label per checkpoint, pinned beside its own stroke. */}
        {stages.map((s, i) => {
          const flipped = s.tick > TICK_COUNT - 10;
          const x = s.tick * TICK_PITCH;
          const place = flipped
            ? { right: TRACK_WIDTH - (x + STROKE_WIDTH) + 13 }
            : { left: x + STROKE_WIDTH + 11 };
          return (
            <span
              key={s.label}
              aria-hidden="true"
              className={['stage-pill', flipped && 'is-flipped', engaged === i && 'is-visible']
                .filter(Boolean)
                .join(' ')}
              style={place}
            >
              {s.label}
            </span>
          );
        })}
      </div>
    </aside>
  );
}

