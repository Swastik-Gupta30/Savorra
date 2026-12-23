import { useEffect, useRef, useState } from 'react';
import { STILL, useMedia } from '../lib/use-media';
import { Tiffin } from '../ui/steel';
import { loadTiffin, rgbOf, whileSeen, type Live, type Tone } from './live';
import { LID_CLOSED, TIER_HEIGHT, TIERS, tierClosed } from './layout';

interface Packing {
  /** What is engraved on each tier, from the first one packed (at the bottom) to the last. */
  words: readonly string[];
  /** How many tiers are on the stack. */
  packed: number;
  lid: 'off' | 'above' | 'shut';
  tone: Tone;
}

/** A tiffin that gets packed tier by tier, beside the questions that fill it. */
export function PackingTiffin(props: Packing) {
  const { words, packed, lid, tone } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<Live>(undefined);
  const [state, setState] = useState<'loading' | 'live' | 'flat'>('loading');
  const still = useMedia(STILL);
  const first = useRef(props);

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const page = new AbortController();
    let stop = () => {};
    const { words, tone } = first.current;
    loadTiffin(target, fromTop(words), tone, page.signal).then(
      (loaded) => {
        if (!loaded) return;
        live.current = loaded;
        arrange(loaded, first.current, 0);
        if (still) loaded.scene.render();
        else stop = whileSeen(target, loaded.scene.render);
        setState('live');
      },
      () => page.signal.aborted || setState('flat'),
    );
    return () => {
      page.abort();
      stop();
      live.current?.gsap.killTweensOf(movingParts(live.current.scene));
      live.current?.scene.dispose();
      live.current = undefined;
    };
  }, [still]);

  const engraved = words.join('\n');
  useEffect(() => {
    first.current = { words: engraved.split('\n'), packed, lid, tone };
    if (!live.current) return;
    arrange(live.current, first.current, still ? 0 : 0.9);
    if (still) live.current.scene.render();
  }, [engraved, packed, lid, tone, still]);

  return (
    <div className={`packing packing-${state}`} aria-hidden="true">
      <Tiffin
        tiers={words.slice(0, Math.max(packed, 1)).toReversed()}
        lid={lid === 'shut' ? 'shut' : 'open'}
      />
      <canvas key={String(still)} ref={canvas} />
    </div>
  );
}

/** The scene counts its tiers from the top. */
const fromTop = (words: readonly string[]): string[] =>
  Array.from({ length: TIERS }, (_, index) => words[TIERS - 1 - index] ?? '');

const movingParts = ({ state, lid, frame, tiers }: Live['scene']): object[] => [
  state,
  state.tone,
  state.marks,
  lid.position,
  lid.rotation,
  frame.position,
  frame.rotation,
  ...tiers.map((tier) => tier.position),
];

const written = new WeakMap<Live['scene'], string[]>();

/** Moves everything to where it belongs now, from wherever it is. */
function arrange({ scene, gsap }: Live, { words, packed, lid, tone }: Packing, seconds: number) {
  const { state } = scene;
  gsap.killTweensOf(movingParts(scene));
  const to = { duration: seconds, ease: 'power3.inOut' };
  const height = packed * TIER_HEIGHT + (lid === 'off' ? 0 : lid === 'above' ? 1.5 : 0.85);
  gsap.to(state, {
    ...to,
    y: -height / 2,
    zoom: Math.min(1.45, 5.3 / (height + 1.6)),
    tilt: lid === 'off' ? 0.26 : 0.16,
    turn: lid === 'shut' ? -0.12 : 0,
  });
  gsap.to(state.tone, { ...rgbOf(tone), duration: seconds, ease: 'power1.inOut' });

  scene.tiers.forEach((tier, index) => {
    const isPacked = index >= TIERS - packed;
    const y = tierClosed(index) + (isPacked ? 0 : 7);
    gsap.to(tier.position, { ...to, y, ease: isPacked ? 'power3.out' : 'power2.in' });
  });
  const lidUp = { off: 9, above: 0.75, shut: 0 }[lid];
  gsap.to(scene.lid.position, { ...to, y: LID_CLOSED + lidUp });
  gsap.to(scene.lid.rotation, { ...to, z: lid === 'above' ? 0.16 : 0 });
  // The clip swings over last.
  const clipped = lid === 'shut';
  const swing = { ...to, delay: clipped ? seconds * 0.7 : 0, duration: seconds * 0.6 };
  scene.frame.visible = clipped;
  if (seconds > 0 && clipped) scene.frame.rotation.x = -1.6;
  gsap.to(scene.frame.rotation, { ...swing, x: 0 });

  const before = written.get(scene) ?? [];
  const now = fromTop(words);
  now.forEach((text, index) => {
    if (text !== before[index]) {
      scene.write(index, text);
      state.marks[index] = 0;
    }
    const marked = text === '' ? 0 : 1;
    gsap.to(state.marks, {
      [index]: marked,
      duration: seconds * 0.8,
      ease: 'none',
      overwrite: false,
    });
  });
  written.set(scene, now);
}
