export type Stage = {
  label: string;
  caption: string;
  image: string;
  /** Tick index on the scrubber where this stage begins (a major tick). */
  tick: number;
};

/** Scrubber geometry from the design: 47 ticks (2px wide, 8px apart), major ticks mark stages. */
export const TICK_COUNT = 47;
export const TICK_PITCH = 10;

export const hepaticProgression = {
  title: 'Hepatic injury',
  stages: [
    {
      label: 'Healthy',
      caption: 'Normal liver structure and function with no visible signs of injury.',
      image: '/assets/liver-healthy.png',
      tick: 0,
    },
    {
      label: 'Early injury',
      caption: 'Mild fatty changes and cellular damage begin to appear.',
      image: '/assets/liver-early-injury.png',
      tick: 12,
    },
    {
      label: 'Moderate damage',
      caption: 'Persistent injury causes inflammation and tissue damage.',
      image: '/assets/liver-moderate-damage.png',
      tick: 24,
    },
    {
      label: 'Fibrosis',
      caption: 'Collagen accumulates, forming scar tissue within the liver.',
      image: '/assets/liver-fibrosis.png',
      tick: 36,
    },
    {
      label: 'Cirrhosis',
      caption: 'Extensive scarring disrupts normal liver structure and impairs function.',
      image: '/assets/liver-cirrhosis.png',
      tick: 46,
    },
  ] satisfies Stage[],
};

export function stageIndexAt(stages: Stage[], tick: number) {
  let index = 0;
  stages.forEach((s, i) => {
    if (tick >= s.tick) index = i;
  });
  return index;
}
