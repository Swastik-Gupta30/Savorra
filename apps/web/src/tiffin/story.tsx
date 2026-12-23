import type { gsap as Gsap } from 'gsap';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { STILL, useMedia } from '../lib/use-media';
import { Tiffin } from '../ui/steel';
import { LID_CLOSED, tierClosed } from './layout';
import { loadTiffin, rgbOf, TONES, whileSeen, type Live, type Tone } from './live';

const WORDS = ['kuch teekha', 'no cashews', '₹120.60', 'haan'];
const TURNS: Tone[] = ['leaf', 'haldi', 'mirch', 'neel', 'leaf', 'haldi'];

/**
 * An order as a tiffin that opens and shuts while the page scrolls. Its panels are the children, in
 * order, and each is on screen during its own stretch of the scroll. Without motion, or without 3D,
 * they simply follow each other.
 */
export function Story({ children }: { children: ReactNode }) {
  const story = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const still = useMedia(STILL);
  const wide = useMedia('(min-width: 60rem)');
  const [state, setState] = useState<'loading' | 'live' | 'open' | 'flat'>('loading');

  useEffect(() => {
    const section = story.current;
    const target = canvas.current;
    if (!section || !target) return;
    const page = new AbortController();
    let undo = () => {};
    const start = async () => {
      const [live, { ScrollTrigger }] = await Promise.all([
        loadTiffin(target, WORDS, 'leaf', page.signal),
        import('gsap/ScrollTrigger'),
      ]);
      if (!live) return;
      if (still) {
        layOut(live);
        undo = () => live.scene.dispose();
        return setState('open');
      }
      live.gsap.registerPlugin(ScrollTrigger);
      undo = play(live, section, target, wide);
      setState('live');
    };
    start().catch(() => page.signal.aborted || setState('flat'));
    return () => {
      page.abort();
      undo();
    };
  }, [still, wide]);

  const stacked = still || state === 'flat';
  return (
    <section
      ref={story}
      className={`story is-${state} ${stacked ? 'is-stacked' : ''}`}
      aria-label="How an order is made"
    >
      <div className="story-pin">
        <canvas key={`${still} ${wide}`} ref={canvas} aria-hidden="true" />
        {state === 'flat' && <Tiffin tiers={WORDS} lid="open" />}
        {children}
      </div>
    </section>
  );
}

/** Everything open at once, for people who asked for no motion. */
function layOut({ scene }: Live) {
  const { tiers, lid, frame, state } = scene;
  tiers.forEach((tier, index) => (tier.position.y = tierClosed(index) * 1.35));
  lid.position.y = LID_CLOSED * 1.35 + 0.35;
  frame.visible = false;
  Object.assign(state, { marks: [1, 1, 1, 1], turn: 0, zoom: 0.7, y: -2.35 });
  scene.render();
}

function play(
  { scene, gsap }: Live,
  section: HTMLElement,
  canvas: HTMLCanvasElement,
  wide: boolean,
): () => void {
  const { tiers, lid, frame, state } = scene;
  const raise = wide ? 0 : 0.55; // on a phone the words are below the tiffin
  scene.warm(TURNS.map(rgbOf));
  Object.assign(state, wide ? { y: -4.05, zoom: 1.3 } : { y: -4.6, zoom: 1.2 });

  const context = gsap.context(() => {
    const line = gsap.timeline({
      defaults: { ease: 'power2.inOut' },
      scrollTrigger: { trigger: section, start: 'top top', end: 'bottom bottom', scrub: 0.7 },
    });
    // Both ends of each change are named: read from the page, the first one can come out black.
    const colours = (tone: Tone) => ({ '--paper': TONES[tone].paper, '--ink': TONES[tone].ink });
    let before: Tone = 'leaf';
    const turn = (tone: Tone, at: number) => {
      const to = { ...colours(tone), duration: 0.45, immediateRender: false };
      line
        .to(state.tone, { ...rgbOf(tone), duration: 0.45 }, at)
        .fromTo(section, colours(before), to, at);
      before = tone;
    };

    // Unclip it, lift the lid, then bring one tier at a time to the middle.
    line
      .to(state, { y: -1.72 + raise, zoom: 1, tilt: 0.13, duration: 0.5 }, 0)
      .to(frame.rotation, { x: -1.9, duration: 0.5 }, 0.3)
      .to(frame.position, { z: -1.2, y: -1.5, duration: 0.5 }, 0.32)
      .set(frame, { visible: false }, 0.8)
      .to(lid.position, { y: '+=5', duration: 0.6 }, 0.5)
      .to(lid.rotation, { z: 0.35, duration: 0.6 }, 0.5);
    const show = (tier: number, at: number) => {
      const gap = wide ? 2.7 : 6;
      tiers.forEach(({ position }, i) => {
        const y = i < tier ? 6 + tier - i : 1.32 - (i - tier) * gap;
        line.to(position, { y, duration: 0.6 }, at);
      });
      line
        .to(state, { turn: 0, tilt: 0.3, zoom: wide ? 1.42 : 1.2, duration: 0.6 }, at)
        .to(state.marks, { [tier]: 1, duration: 0.5, ease: 'none' }, at + 0.4);
      if (tier < 3)
        line.to(state.fillings, { [tier]: 1, duration: 0.6, ease: 'power1.out' }, at + 0.35);
    };
    show(0, 0.6);
    turn('haldi', 0.55);
    show(1, 1.75);
    turn('mirch', 1.7);
    line.to(state, { away: 1, duration: 0.55, ease: 'power2.in' }, 2.45);
    show(2, 2.95);
    turn('neel', 2.9);
    show(3, 4.1);
    turn('leaf', 4.05);

    // Stack it up again and clip it shut.
    line
      .to(state.fillings, { 0: 0, 1: 0, 2: 0, duration: 0.2 }, 4.9)
      .to(state, { turn: 0.02, tilt: 0.13, zoom: 1, duration: 0.6 }, 5.05);
    tiers.forEach(({ position }, i) => {
      const move = { y: tierClosed(i), duration: 0.6, ease: 'power3.inOut' };
      line.to(position, move, 5.05 + (3 - i) * 0.06);
    });
    line
      .to(lid.position, { y: LID_CLOSED, duration: 0.55 }, 5.25)
      .to(lid.rotation, { z: 0, duration: 0.5 }, 5.25)
      .set(frame, { visible: true }, 5.45)
      .to(frame.rotation, { x: 0, duration: 0.4 }, 5.5)
      .to(frame.position, { z: 0, y: 0, duration: 0.4 }, 5.5);
    turn('haldi', 5.3);
    const beside = wide || canvas.clientWidth > canvas.clientHeight;
    line.to(state, { x: beside ? 1.9 : 0, duration: 0.5 }, 5.6).to({}, { duration: 0.35 }, 6.1);

    showPanels(line, section);
  }, section);

  const follow = (event: PointerEvent) =>
    gsap.to(state, {
      pointer: event.clientX / window.innerWidth - 0.5,
      duration: 1,
      overwrite: 'auto',
    });
  window.addEventListener('pointermove', follow);
  const stop = whileSeen(canvas, scene.render);
  return () => {
    stop();
    window.removeEventListener('pointermove', follow);
    context.revert();
    gsap.killTweensOf(state);
    scene.dispose();
  };
}

/** From when to when each panel is on screen, in the timeline's own time. */
const STRETCHES: [from: number, to: number | null][] = [
  [0, 0.42],
  [0.95, 1.85],
  [2.1, 3.05],
  [3.3, 4.2],
  [4.45, 5.2],
  [5.65, null],
];

// Only the opacity changes, so a screen reader can still read every panel.
function showPanels(line: ReturnType<typeof Gsap.timeline>, section: HTMLElement) {
  section.querySelectorAll('.panel').forEach((panel, index) => {
    const [from, to] = STRETCHES[index] ?? [0, null];
    if (from > 0)
      line.fromTo(
        panel,
        { opacity: 0, y: 48 },
        { opacity: 1, y: 0, duration: 0.22, ease: 'power2.out' },
        from,
      );
    if (to !== null)
      line.to(panel, { opacity: 0, y: -48, duration: 0.18, ease: 'power2.in' }, to - 0.18);
    // A link nobody can see must not be clicked or reached with the keyboard.
    const links = panel.querySelectorAll('a');
    if (links.length > 0 && to !== null) line.set(links, { visibility: 'hidden' }, to);
    const rows = panel.querySelectorAll('.bill > div');
    if (rows.length > 0)
      line.from(rows, { opacity: 0, x: 40, stagger: 0.07, duration: 0.18 }, from + 0.15);
  });
}
