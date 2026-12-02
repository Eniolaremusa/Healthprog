import type { TransitionConfig } from 'dialkit';

/*
 * Turns a DialKit transition (easing curve or spring) into a plain-language note about how
 * an element will move with it. Read from the curve's actual shape: speed at the start and
 * end (Bézier tangents), overshoot, and duration — or, for springs, bounce and settle time.
 */

export type MotionNote = { motion: string; feel: string };

const ms = (seconds: number) => `${Math.round(seconds * 1000)}ms`;

function pace(seconds: number) {
  if (seconds < 0.1) return 'almost instantly';
  if (seconds < 0.3) return 'quickly';
  if (seconds < 0.45) return 'at a relaxed pace';
  if (seconds < 0.7) return 'slowly';
  return 'very slowly';
}

/** Slope of the curve where it leaves (0,0) or arrives at (1,1), from the control points. */
function endpointSlopes([x1, y1, x2, y2]: [number, number, number, number]) {
  const slope = (dx: number, dy: number) => (Math.abs(dx) < 1e-6 ? (Math.abs(dy) < 1e-6 ? 1 : Infinity) : dy / dx);
  const startDir = Math.hypot(x1, y1) > 1e-6 ? [x1, y1] : Math.hypot(x2, y2) > 1e-6 ? [x2, y2] : [1, 1];
  const endDir = Math.hypot(1 - x2, 1 - y2) > 1e-6 ? [1 - x2, 1 - y2] : [1 - x1, 1 - y1];
  return { start: slope(startDir[0], startDir[1]), end: slope(endDir[0], endDir[1]) };
}

/** Lowest and highest progress the curve reaches (outside 0–1 means anticipation/overshoot). */
function progressRange([, y1, , y2]: [number, number, number, number]) {
  let lo = 0;
  let hi = 1;
  for (let i = 1; i < 100; i++) {
    const t = i / 100;
    const u = 1 - t;
    const y = 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  return { lo, hi };
}

function describeEasing(subject: string, duration: number, ease: [number, number, number, number]): MotionNote {
  const { start, end } = endpointSlopes(ease);
  const { lo, hi } = progressRange(ease);

  if (Math.abs(start - 1) < 0.15 && Math.abs(end - 1) < 0.15 && lo > -0.001 && hi < 1.001) {
    return {
      motion: `${subject} moves at one constant speed for ${ms(duration)}, then stops dead.`,
      feel: 'Linear motion feels mechanical for UI; fine for progress bars or looping motion.',
    };
  }

  const startText =
    lo < -0.01
      ? 'pulls back slightly before it moves (anticipation)'
      : start >= 2.5
        ? 'bursts out fast'
        : start >= 1.3
          ? 'starts briskly'
          : start >= 0.6
            ? 'starts at an even pace'
            : start >= 0.25
              ? 'starts gently'
              : 'starts very slowly (a noticeable pause before it gets going)';

  const endText =
    end <= 0.25
      ? 'glides softly into place'
      : end <= 0.6
        ? 'eases smoothly to a stop'
        : end <= 1.5
          ? 'keeps its speed almost to the end and stops fairly firmly'
          : 'is still moving fast when it arrives and may jerk to a stop';

  let motion = `${subject} ${startText}, then ${endText}. It takes ${ms(duration)}, so it arrives ${pace(duration)}.`;
  if (hi > 1.01) motion += ` It overshoots its final position by about ${Math.round((hi - 1) * 100)}% and pulls back.`;

  let feel: string;
  if (end > 1.5) feel = 'The hard landing suits exits better than entrances.';
  else if ((start < 0.25 || lo < -0.01) && duration >= 0.2)
    feel = 'The slow or backward start can feel laggy for something that appears in response to the user.';
  else if (start >= 1.3 && end <= 0.6 && duration <= 0.35) feel = 'Responsive and polished — a good fit for entrances.';
  else if (start < 0.6 && end <= 0.6) feel = 'Smooth and deliberate; better for larger moves than small pop-ins.';
  else if (duration > 0.5) feel = 'Long enough that people may wait on it; consider shortening.';
  else feel = 'Balanced; check it feels responsive enough at this length.';
  if (hi > 1.1) feel += ' The overshoot reads as playful.';

  return { motion, feel };
}

function describeSpringBounce(subject: string, duration: number, bounce: number): MotionNote {
  const settle =
    bounce <= 0.02
      ? 'settles with no overshoot'
      : bounce <= 0.15
        ? 'settles with a barely visible overshoot'
        : bounce <= 0.3
          ? 'overshoots a little and settles with a soft bounce'
          : bounce <= 0.5
            ? 'bounces noticeably before it settles'
            : 'wobbles back and forth before it settles';

  const motion = `${subject} starts at full speed, slows as it arrives, and ${settle} — ${pace(duration)} (~${ms(duration)}).`;

  let feel: string;
  if (bounce > 0.5) feel = 'Playful to the point of cartoonish for UI; keep bounce under ~0.3 for interface elements.';
  else if (bounce > 0.3) feel = 'Lively and energetic; may draw more attention than a toolbar needs.';
  else if (duration <= 0.3 && bounce <= 0.15) feel = 'Snappy and soft — feels like it gently pops into place.';
  else if (duration <= 0.3) feel = 'Snappy with a little character.';
  else if (duration > 0.5) feel = 'Slow for a spring; it may feel floaty.';
  else feel = 'Calm and controlled.';

  return { motion, feel };
}

function describeSpringPhysics(subject: string, stiffness: number, damping: number, mass: number): MotionNote {
  const omega = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const overshoot = zeta < 1 ? Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta)) : 0;
  // Time to get within ~2% of the target.
  const settle = zeta < 1 ? 4 / (zeta * omega) : 4 / (omega * (zeta - Math.sqrt(zeta * zeta - 1)));

  const settleText =
    overshoot < 0.005
      ? zeta > 1.3
        ? 'creeps the last few pixels into place'
        : 'settles with no overshoot'
      : overshoot < 0.05
        ? `overshoots by about ${Math.max(1, Math.round(overshoot * 100))}% and settles`
        : overshoot < 0.2
          ? `overshoots by about ${Math.round(overshoot * 100)}% and bounces before settling`
          : `overshoots by about ${Math.round(overshoot * 100)}% and oscillates before settling`;

  const motion = `${subject} starts at full speed and ${settleText}, coming to rest after ~${ms(settle)}.`;

  let feel: string;
  if (overshoot >= 0.2) feel = 'Very bouncy; reads as cartoonish for UI. Raise damping.';
  else if (zeta > 1.3) feel = 'Over-damped: the slow tail can make it feel sluggish. Lower damping.';
  else if (settle > 0.8) feel = 'Long settle; it may feel floaty. Raise stiffness.';
  else if (overshoot >= 0.05) feel = 'Lively, with visible spring.';
  else feel = 'Controlled and soft.';

  return { motion, feel };
}

export function describeTransition(t: TransitionConfig, subject = 'The element'): MotionNote {
  if (t.type === 'easing') return describeEasing(subject, t.duration, t.ease);
  if (t.visualDuration !== undefined || t.bounce !== undefined) {
    return describeSpringBounce(subject, t.visualDuration ?? 0.3, t.bounce ?? 0.25);
  }
  // Motion's defaults when a physics value is omitted.
  return describeSpringPhysics(subject, t.stiffness ?? 100, t.damping ?? 10, t.mass ?? 1);
}
