import type { gsap as Gsap } from 'gsap';
import type { TiffinScene } from './scene';

/** The colours the page turns, as the background and the words on it. */
export const TONES = {
  leaf: { paper: '#0f4a35', ink: '#fff3d6' },
  haldi: { paper: '#eca91f', ink: '#2a1505' },
  mirch: { paper: '#ae2318', ink: '#fff1dc' },
  neel: { paper: '#1f3d94', ink: '#eef3ff' },
} as const;
export type Tone = keyof typeof TONES;

export const rgbOf = (tone: Tone) => {
  const hex = Number.parseInt(TONES[tone].paper.slice(1), 16);
  return { r: (hex >> 16) / 255, g: ((hex >> 8) & 255) / 255, b: (hex & 255) / 255 };
};

export interface Live {
  scene: TiffinScene;
  gsap: typeof Gsap;
}

/**
 * The 3D tiffin and what moves it. Loaded only by the pages that show it, after their words are on
 * the screen. Rejects when the browser can't draw in 3D, and the page then does without. Resolves to
 * null if the page has gone meanwhile: two scenes on one canvas would spoil each other's colours.
 */
export async function loadTiffin(
  canvas: HTMLCanvasElement,
  words: readonly string[],
  tone: Tone,
  signal: AbortSignal,
): Promise<Live | null> {
  const [{ createTiffin }, { gsap }] = await Promise.all([
    import('./scene'),
    import('gsap'),
    document.fonts.load('600 40px "Anek Latin Variable"').catch(() => []), // the engraving uses it
  ]);
  if (signal.aborted) return null;
  return { scene: createTiffin(canvas, words, rgbOf(tone)), gsap };
}

/** Draws every frame while the canvas is on the screen. */
export function whileSeen(canvas: HTMLCanvasElement, draw: (time: number) => void): () => void {
  let frame = 0;
  let seen = false;
  const tick = (time: number) => {
    draw(time);
    frame = seen ? requestAnimationFrame(tick) : 0;
  };
  const watch = new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? false;
    if (seen && frame === 0) frame = requestAnimationFrame(tick);
  });
  watch.observe(canvas);
  return () => {
    seen = false;
    watch.disconnect();
    cancelAnimationFrame(frame);
  };
}
