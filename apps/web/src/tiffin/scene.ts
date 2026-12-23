import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LID_CLOSED, TIER_HEIGHT, TIERS, tierClosed } from './layout';

// The steel tiffin in 3D: four tiers, a lid and the frame that clips them together. Whoever uses it
// moves the parts and `state`, and `render` draws one frame.

const RADIUS = 1.18;

type Corner = [radius: number, y: number, bevel?: number];
interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Turns a list of corners into a smooth shape, the way a lathe would. */
function turned(corners: readonly Corner[], segments = 128): THREE.LatheGeometry {
  const path = new THREE.Path();
  corners.forEach(([x, y, bevel = 0.02], i) => {
    const before = corners[i - 1];
    const after = corners[i + 1];
    if (!before) return void path.moveTo(x, y);
    if (!after) return void path.lineTo(x, y);
    const [px, py] = before;
    const [nx, ny] = after;
    const back = Math.hypot(px - x, py - y);
    const on = Math.hypot(nx - x, ny - y);
    const cut = Math.min(bevel, back / 2, on / 2);
    path.lineTo(x + ((px - x) / back) * cut, y + ((py - y) / back) * cut);
    path.quadraticCurveTo(x, y, x + ((nx - x) / on) * cut, y + ((ny - y) / on) * cut);
  });
  return new THREE.LatheGeometry(path.getPoints(6), segments);
}

interface Engraving {
  texture: THREE.CanvasTexture;
  /** Hammers the words in, from none of the dots (0) to all of them (1). */
  draw: (progress: number) => void;
  write: (text: string) => void;
}

/** Words hammered into steel dot by dot, the way names are put on a family's tiffin. */
function engraving(text: string): Engraving {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 256;
  const probe = document.createElement('canvas');
  probe.width = 1024;
  probe.height = 128;
  const letters = probe.getContext('2d', { willReadFrequently: true });
  const steel = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  texture.colorSpace = THREE.SRGBColorSpace;

  let dots: [number, number][] = [];
  let shown = -1;
  const write = (words: string) => {
    if (!letters) return;
    letters.clearRect(0, 0, 1024, 128);
    let size = 96;
    do {
      size -= 4;
      letters.font = `600 ${size}px "Anek Latin Variable", sans-serif`;
    } while (size > 28 && letters.measureText(words).width > 560);
    letters.textAlign = 'center';
    letters.textBaseline = 'middle';
    letters.fillText(words, 512, 68);
    const { data } = letters.getImageData(0, 0, 1024, 128);
    dots = [];
    for (let x = 0; x < 1024; x += 4)
      for (let y = 0; y < 128; y += 4)
        if ((data[(y * 1024 + x) * 4 + 3] ?? 0) > 130) dots.push([x * 2, y * 2]);
    shown = -1;
  };
  const draw = (progress: number) => {
    const count = Math.round(dots.length * progress);
    if (!steel || count === shown) return;
    shown = count;
    steel.clearRect(0, 0, 2048, 256);
    const punch = (style: string, dx: number, dy: number, radius: number) => {
      steel.fillStyle = style;
      for (const [x, y] of dots.slice(0, count)) {
        steel.beginPath();
        steel.arc(x + dx, y + dy, radius, 0, 7);
        steel.fill();
      }
    };
    // The lit lower edge of each dent keeps the words readable where the steel is dark.
    punch('rgba(255,255,255,.85)', 1.6, 3.4, 4.4);
    punch('rgb(10,7,6)', 0, 0, 4.6);
    texture.needsUpdate = true;
  };
  write(text);
  draw(0);
  return { texture, draw, write };
}

function chilli(): THREE.Object3D {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.5, 0.02, 0),
    new THREE.Vector3(-0.25, -0.06, 0.02),
    new THREE.Vector3(0.05, -0.05, 0),
    new THREE.Vector3(0.32, 0.05, -0.02),
    new THREE.Vector3(0.52, 0.2, 0),
  ]);
  const body = new THREE.TubeGeometry(curve, 48, 0.1, 18);
  shape(body, (index, point) => {
    const u = Math.floor(index / 19) / 48;
    const middle = curve.getPointAt(Math.min(1, u));
    const thickness = Math.min(1, u * 9 + 0.35) * Math.pow(1 - u, 0.55) + 0.02;
    point.sub(middle).multiplyScalar(thickness).add(middle);
  });
  const stem = new THREE.TubeGeometry(
    new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.49, 0.02, 0),
      new THREE.Vector3(-0.62, 0.05, 0),
      new THREE.Vector3(-0.68, 0.2, 0),
    ),
    16,
    0.028,
    10,
  );
  const red = { color: '#c4160e', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12 };
  return new THREE.Group().add(
    new THREE.Mesh(body, new THREE.MeshPhysicalMaterial(red)),
    new THREE.Mesh(stem, new THREE.MeshStandardMaterial({ color: '#4d7a2b', roughness: 0.6 })),
  );
}

function cashew(): THREE.Object3D {
  const arc = 3.5;
  const body = new THREE.TorusGeometry(0.2, 0.115, 24, 60, arc);
  const middle = new THREE.Vector3();
  shape(body, (index, point) => {
    const u = (index % 61) / 60;
    middle.set(Math.cos(u * arc) * 0.2, Math.sin(u * arc) * 0.2, 0);
    const rounded = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(u * 2 - 1), 5)));
    point
      .sub(middle)
      .multiplyScalar(rounded * (0.86 + 0.3 * u))
      .add(middle);
  });
  const nut = { color: '#f0d3a0', roughness: 0.48, sheen: 0.5, sheenColor: '#fff2d8' };
  return new THREE.Mesh(body, new THREE.MeshPhysicalMaterial(nut));
}

function coin(): THREE.Object3D {
  const face: Corner[] = [
    [0, 0],
    [0.27, 0, 0.01],
    [0.27, 0.05, 0.01],
    [0.235, 0.05, 0.006],
    [0.23, 0.036, 0.006],
    [0, 0.036],
  ];
  const brass = { color: '#e8ae45', metalness: 0.85, roughness: 0.34 };
  return new THREE.Mesh(turned(face, 64), new THREE.MeshStandardMaterial(brass));
}

/** Moves every point of a shape, then lights it again. */
function shape(
  geometry: THREE.BufferGeometry,
  move: (index: number, point: THREE.Vector3) => void,
): void {
  const points = geometry.getAttribute('position');
  const point = new THREE.Vector3();
  for (let i = 0; i < points.count; i++) {
    point.fromBufferAttribute(points, i);
    move(i, point);
    points.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
}

/** The bent strap that carries the tiers, seen from the front. */
function strapShape(top: number): THREE.Shape {
  const halfWidth = RADIUS + 0.17;
  const outline = (inset: number) => {
    const path = new THREE.Path();
    const w = halfWidth - inset;
    const low = -0.09 + inset;
    const high = top + 0.5 - inset;
    const bend = Math.max(0.05, 0.42 - inset);
    path.moveTo(-w + bend, low);
    path.lineTo(w - bend, low);
    path.quadraticCurveTo(w, low, w, low + bend);
    path.lineTo(w, high - bend * 1.6);
    path.bezierCurveTo(w, high, w * 0.62, high, 0, high);
    path.bezierCurveTo(-w * 0.62, high, -w, high, -w, high - bend * 1.6);
    path.lineTo(-w, low + bend);
    path.quadraticCurveTo(-w, low, -w + bend, low);
    return path.getPoints(24);
  };
  const strap = new THREE.Shape(outline(0));
  strap.holes.push(new THREE.Path(outline(0.055)));
  return strap;
}

const WALL: Corner[] = [
  [0, 0.02],
  [RADIUS - 0.14, 0.02, 0.03],
  [RADIUS - 0.05, 0, 0.03],
  [RADIUS, 0.05, 0.05],
  [RADIUS, 0.1, 0.01],
  [RADIUS + 0.018, 0.12, 0.02],
  [RADIUS, 0.14, 0.01],
  [RADIUS, TIER_HEIGHT - 0.15, 0.01],
  [RADIUS + 0.018, TIER_HEIGHT - 0.13, 0.02],
  [RADIUS, TIER_HEIGHT - 0.11, 0.01],
  [RADIUS, TIER_HEIGHT - 0.07, 0.03],
  [RADIUS + 0.05, TIER_HEIGHT - 0.045, 0.03],
  [RADIUS + 0.05, TIER_HEIGHT - 0.004, 0.03],
  [RADIUS - 0.02, TIER_HEIGHT - 0.004, 0.03],
  [RADIUS - 0.045, TIER_HEIGHT - 0.05, 0.03],
  [RADIUS - 0.045, 0.1, 0.06],
  [RADIUS - 0.12, 0.05, 0.05],
  [0, 0.05],
];
const LID: Corner[] = [
  [0, 0.25],
  [0.35, 0.25, 0.08],
  [0.42, 0.21, 0.05],
  [0.9, 0.18, 0.2],
  [RADIUS - 0.02, 0.1, 0.08],
  [RADIUS + 0.03, 0.02, 0.03],
  [RADIUS + 0.075, 0.015, 0.02],
  [RADIUS + 0.075, -0.03, 0.02],
  [RADIUS - 0.05, -0.03, 0.02],
  [RADIUS - 0.06, 0.05, 0.04],
  [0, 0.18],
];

export type TiffinScene = ReturnType<typeof createTiffin>;

const LOOK = { antialias: true, alpha: true, powerPreference: 'high-performance' } as const;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/**
 * Throws without a graphics card. The browser can still draw in 3D then, but on the processor: a few
 * frames a second, with the whole page stuck in between.
 */
function hardwareContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', { ...LOOK, failIfMajorPerformanceCaveat: true });
  if (!gl) throw new Error('No fast 3D here');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  if (SOFTWARE.test(name)) throw new Error(`No fast 3D here, only ${name}`);
  return gl;
}

/** Throws when the browser can't draw in 3D, or only slowly. */
export function createTiffin(canvas: HTMLCanvasElement, words: readonly string[], tone: Rgb) {
  const renderer = new THREE.WebGLRenderer({ canvas, context: hardwareContext(canvas), ...LOOK });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(22, 1, 0.1, 100);

  // A small photo studio around it. The walls take the page's colour, so the steel reflects it.
  const studio = new THREE.Scene();
  const walls = new THREE.Color();
  studio.background = walls;
  const lamp = (
    size: [number, number],
    at: [number, number, number],
    power: number,
    tint = '#fff',
  ) => {
    const glow = new THREE.Color(tint).multiplyScalar(power);
    const material = new THREE.MeshBasicMaterial({ color: glow, side: THREE.DoubleSide });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
    panel.position.set(...at);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  };
  lamp([1.6, 9], [-7, 2, 3.5], 9);
  lamp([0.5, 9], [-4.2, 1, 6.5], 5);
  lamp([2.6, 8], [7.5, 2, 1], 6, '#ffe9c8');
  lamp([0.35, 9], [4.6, 1, 6], 4);
  lamp([9, 4], [0, 9, 1], 5);
  lamp([20, 20], [0, -8, 0], 0.05);
  lamp([1.3, 9], [-1.9, 1, 7.5], 0.02); // two dark cards, for edges in the reflection
  lamp([1.1, 9], [6.2, 1, 4.2], 0.02);

  const lights = new THREE.PMREMGenerator(renderer);
  const lit = new Map<string, THREE.WebGLRenderTarget>();
  const grey = new THREE.Color('#5b6064');
  const relight = (color: THREE.Color) => {
    // A colour change is lit in a few steps, and each step is kept: lighting costs a few frames.
    const step = [color.r, color.g, color.b].map((v) => Math.round(v * 9)).join();
    let target = lit.get(step);
    if (!target) {
      walls.copy(color).lerp(grey, 0.62);
      target = lights.fromScene(studio, 0.015, 0.1, 50, { size: 128 });
      lit.set(step, target);
    }
    scene.environment = target.texture;
  };

  const sun = new THREE.DirectionalLight('#fff4e0', 1.6);
  sun.position.set(-3, 5, 6);
  scene.add(sun);
  const steel = new THREE.MeshPhysicalMaterial({
    color: '#dcdfe2',
    metalness: 1,
    roughness: 0.17,
    anisotropy: 0.35,
  });
  const brushed = new THREE.MeshPhysicalMaterial({
    color: '#c9ccd0',
    metalness: 1,
    roughness: 0.34,
    side: THREE.DoubleSide,
  });

  const tiffin = new THREE.Group();
  scene.add(tiffin);
  const wall = turned(WALL);
  const marks = Array.from({ length: TIERS }, (_, i) => engraving(words[i] ?? ''));
  const tiers = marks.map((mark, index) => {
    const tier = new THREE.Group();
    const arc = 2.9;
    const label = new THREE.Mesh(
      new THREE.CylinderGeometry(RADIUS + 0.003, RADIUS + 0.003, 0.46, 96, 1, true, -arc / 2, arc),
      new THREE.MeshBasicMaterial({ map: mark.texture, transparent: true, toneMapped: false }),
    );
    label.position.y = TIER_HEIGHT / 2 - 0.005;
    tier.add(new THREE.Mesh(wall, steel), label);
    tier.position.y = tierClosed(index);
    tiffin.add(tier);
    return tier;
  });

  const lid = new THREE.Group().add(new THREE.Mesh(turned(LID), steel));
  lid.position.y = LID_CLOSED;
  const top = LID_CLOSED + 0.32;
  const strap = new THREE.ExtrudeGeometry(strapShape(top), {
    depth: 0.2,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 24,
  });
  strap.translate(0, 0, -0.1);
  const grip = new THREE.Mesh(
    new RoundedBoxGeometry(0.95, 0.13, 0.3, 5, 0.06),
    new THREE.MeshPhysicalMaterial({ color: '#17110e', roughness: 0.35, clearcoat: 0.6 }),
  );
  grip.position.y = top + 0.47;
  const clip = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.1, 0.34, 4, 0.03), steel);
  clip.position.y = top - 0.02;
  const frame = new THREE.Group().add(new THREE.Mesh(strap, brushed), grip, clip);
  tiffin.add(lid, frame);

  // What rises out of the first three tiers.
  const fillings = [
    { make: chilli, count: 5 },
    { make: cashew, count: 7 },
    { make: coin, count: 6 },
  ].map(({ make, count }, index) => {
    const group = new THREE.Group();
    for (let i = 0; i < count; i++) group.add(make());
    group.visible = false;
    tiers[index]?.add(group);
    return group;
  });

  const state = {
    tone: { ...tone },
    turn: -0.5,
    tilt: 0.16,
    x: 0,
    y: -1.72,
    zoom: 1,
    /** How far each filling has risen out of its tier. */
    fillings: [0, 0, 0],
    /** How far the cashews have been thrown out. */
    away: 0,
    /** How much of each tier's words is engraved. */
    marks: [0, 0, 0, 0],
    pointer: 0,
  };

  let wide = true;
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    wide = camera.aspect > 0.9;
    camera.updateProjectionMatrix();
  };
  const watch = new ResizeObserver(() => {
    resize();
    render();
  });

  const placeFillings = (time: number) => {
    fillings.forEach((group, index) => {
      const out = state.fillings[index] ?? 0;
      group.visible = out > 0.01;
      if (!group.visible) return;
      const count = group.children.length;
      group.children.forEach((piece, i) => {
        const own = (i * 0.618) % 1;
        const angle = (i / count) * Math.PI * 2 + out * 1.6 + own;
        const rise = Math.min(1, Math.max(0, out * 1.5 - own * 0.5));
        const bob = Math.sin(time / 900 + i * 1.7) * 0.04;
        if (index === 2) {
          const height = 0.1 + rise * (0.85 + (i % 3) * 0.36) + bob;
          piece.position.set(Math.cos(angle) * 0.5 * rise, height, Math.sin(angle) * 0.5 * rise);
          const lean = Math.sin(time / 1900 + i * 2);
          piece.rotation.set(1.25 + Math.sin(time / 1500 + i) * 0.35, 0, 0.3 * lean);
        } else {
          const fling = index === 1 ? state.away : 0;
          const reach = 0.62 * rise + fling * (3.4 + own * 2);
          piece.position.set(
            Math.cos(angle) * reach,
            0.15 + rise * (0.85 + own * 0.75) + bob + fling * (1.6 * own - 2.6 * fling),
            Math.sin(angle) * reach * 0.8 + fling * 1.5,
          );
          piece.rotation.set(
            i * 1.3 + time / 3000 + fling * 6,
            angle * 0.7,
            i * 0.9 + time / 4200 + fling * 9,
          );
        }
        piece.scale.setScalar(0.25 + 0.75 * rise);
      });
    });
  };

  const color = new THREE.Color();
  function render(time = 0) {
    color.setRGB(state.tone.r, state.tone.g, state.tone.b, THREE.SRGBColorSpace);
    relight(color);
    marks.forEach((mark, i) => mark.draw(state.marks[i] ?? 0));
    placeFillings(time);
    tiffin.rotation.y = state.turn + state.pointer * 0.25 + Math.sin(time / 3800) * 0.03;
    tiffin.position.set(wide ? state.x : 0, state.y, 0);
    const distance = (16 * (wide ? 1 : Math.max(1, 0.62 / camera.aspect) * 1.18)) / state.zoom;
    camera.position.set(0, Math.sin(state.tilt) * distance, Math.cos(state.tilt) * distance);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }

  /** Lights every step between these colours up front, so nothing stutters later. */
  const warm = (tones: readonly Rgb[]) => {
    tones.slice(1).forEach((to, i) => {
      const from = tones[i] ?? to;
      const mix = (key: keyof Rgb, t: number) => from[key] + (to[key] - from[key]) * t;
      for (let t = 0; t <= 1; t += 0.05)
        relight(color.setRGB(mix('r', t), mix('g', t), mix('b', t), THREE.SRGBColorSpace));
    });
    for (const group of fillings) group.visible = true;
    renderer.compile(scene, camera);
    render();
  };

  resize();
  watch.observe(canvas);
  return {
    tiers,
    lid,
    frame,
    state,
    render,
    warm,
    write: (index: number, text: string) => marks[index]?.write(text),
    dispose: () => {
      watch.disconnect();
      for (const target of lit.values()) target.dispose();
      for (const mark of marks) mark.texture.dispose();
      lights.dispose();
      renderer.dispose();
    },
  };
}
