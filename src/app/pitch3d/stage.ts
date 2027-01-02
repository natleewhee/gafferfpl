import * as THREE from "three";
import { SKIN_STEPS, type HairStyle } from "@/lib/appearance";
import { justSwitched } from "@/lib/teamSwitch";
import { fitTags, type TagItem, type TagState } from "./tagLayout";
import { ballAt, cushionLeg, facing, kickLeg, nextReceiver, passSeconds, receiveHold, setBall, BALL_REST_Y, KICK_AT, type Spot } from "./passes";
import {
  BROADCAST,
  WALL_BRICKS,
  WALL_PER_COURSE,
  GLIDE_SECONDS,
  SWEEP_FROM,
  blend,
  cleanSheetPose,
  clamp01,
  ease,
  focusShot,
  goalPushShot,
  goalPose,
  momentSeconds,
  restingPose,
  momentsFor,
  type MomentKind,
  type Pose,
  type Shot,
} from "./moves";
import { buildStadium, lowPowerDevice } from "./stadium";
import { FrameBudget } from "@/lib/frameBudget";
import { ball, bake, capsule, lathe, P, type Part, type PartOpts } from "./shapes";
import { blastFrom, FALL_SECONDS, fallPose, fallYaw, JUGGLE_SECONDS, juggleBall, jugglePose, knocks, looseDone, stepLoose, type Loose } from "./poke";
import { ballShadow, sharedPitchCanvas, sharedShadowCanvas, sharedSkyCanvas } from "./look";

/* The 3D Squad pitch: stylised low-poly figures in kit colours on a floodlit
 * pitch (the subs are a strip under it, not figures). Built from rounded
 * shapes in code (no model files), each figure merged into a handful of
 * meshes with baked vertex colours.
 *
 * The scene is static, so it only draws when something changes (new lineup,
 * selection, resize): no frame loop, no idle battery cost. */

// Match the look the figures were designed with: colours used as-is (no
// colour-space conversion) and lights at the pre-"physical units" strength.
THREE.ColorManagement.enabled = false;
const LIGHT = Math.PI;

export type FigureDef = {
  id: number;
  name: string;
  kit: { shirt: string; shorts: string; socks: string };
  cm: number;
  skin: number; // index into SKIN_STEPS
  hair: [HairStyle, string];
  captain: boolean;
  vice?: boolean;
  dim?: number; // 0..1, fades players who have not played or are off
  goals?: number; // goals scored: he celebrates when tapped
  cleanSheet?: boolean; // clean sheet: he builds the brick wall when tapped
  sentOff?: boolean; // shown a red card: he stands off the pitch by the touchline

  x: number;
  z: number;
};


function hairParts(style: HairStyle, color: string): Part[] {
  const hy = 2.5;
  const parts: Part[] = [];
  const cap = (r: number, theta: number, o: PartOpts) =>
    P(new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI * theta), color, o);
  switch (style) {
    case "bald":
      break;
    case "buzz":
      parts.push(cap(0.35, 0.5, { y: hy, z: -0.04, sy: 1.08, rx: -0.5 }));
      break;
    case "sidepart":
      parts.push(cap(0.365, 0.52, { y: hy, z: -0.05, sy: 1.08, rx: -0.5 }));
      parts.push(P(ball(0.2), color, { x: -0.1, y: hy + 0.36, z: 0.08, sx: 1.35, sy: 0.55 }));
      break;
    case "curlytop":
      parts.push(cap(0.36, 0.46, { y: hy, z: -0.05, sy: 1.08, rx: -0.5 }));
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        parts.push(P(ball(0.11), color, { x: Math.cos(a) * 0.19, y: hy + 0.38, z: Math.sin(a) * 0.19 - 0.1 }));
      }
      parts.push(P(ball(0.13), color, { y: hy + 0.45, z: -0.1 }));
      break;
    case "curly":
      parts.push(cap(0.43, 0.56, { y: hy + 0.04, z: -0.1, sy: 0.9, rx: -0.5 }));
      break;
    case "bun":
      parts.push(cap(0.365, 0.52, { y: hy, z: -0.03, sy: 1.08, rx: -0.5 }));
      parts.push(P(ball(0.27), color, { y: hy + 0.02, z: -0.24, sx: 0.95, sy: 1.0, sz: 0.7 }));
      parts.push(P(ball(0.16), color, { y: hy + 0.42, z: -0.2 }));
      break;
    case "waves":
      parts.push(cap(0.385, 0.58, { y: hy, z: -0.03, sy: 1.06, rx: -0.5 }));
      parts.push(P(ball(0.13), color, { x: -0.31, y: hy - 0.06, z: -0.08 }));
      parts.push(P(ball(0.13), color, { x: 0.31, y: hy - 0.06, z: -0.08 }));
      break;
    default: // crop
      parts.push(cap(0.365, 0.52, { y: hy, z: -0.05, sy: 1.08, rx: -0.5 }));
  }
  return parts;
}

/** Heights about 1.5 times stronger than real, so the differences read on a phone. */
const scaleFor = (cm: number) => 1 + ((cm - 183) / 183) * 1.5;

type Joints = { body: THREE.Group; armL: THREE.Group; armR: THREE.Group; hipL: THREE.Group; hipR: THREE.Group; kneeL: THREE.Group; kneeR: THREE.Group };
/** What a figure is doing besides standing: celebrations queued for a tap, a glide to a new spot. */
type Anim = {
  queue: MomentKind[];
  current: { kind: MomentKind; t: number; burst: boolean } | null;
  slide: { fromX: number; fromZ: number; t: number; dur: number; run?: boolean; walk?: boolean } | null; // run: on from the touchline; walk: sent off
  pop: number | null; // seconds since he appeared, for a new arrival
  yaw: number; // how far he is turned (towards the ball while it is passed around)
  fall: { t: number; yaw: number } | null; // knocked over: t is negative until it is his turn to go
};
type Figure = {
  g: THREE.Group;
  ring: THREE.Mesh;
  band: THREE.Mesh | null; // the captain's (or vice's) ring on the grass
  flash: number | null; // seconds into the "new captain" flash
  hit: THREE.Mesh;
  scale: number;
  def: FigureDef;
  owned: THREE.BufferGeometry[];
  disposables: { dispose(): void }[];
  mat: THREE.Material;
  joints: Joints;
  wall: THREE.InstancedMesh | null; // the clean-sheet brick wall
  anim: Anim;
  homeX: number;
  homeZ: number;
};

function buildFigure(def: FigureDef, shadowTex: THREE.Texture): Figure {
  const { kit } = def;
  const skin = SKIN_STEPS[def.skin] ?? SKIN_STEPS[2];
  const boot = "#15171c";
  const owned: THREE.BufferGeometry[] = [];
  const keep = (g: THREE.BufferGeometry) => (owned.push(g), g);

  const body = keep(
    bake([
      P(lathe([[0.0001, 1.0], [0.34, 1.02], [0.38, 1.2], [0.37, 1.42], [0.44, 1.7], [0.47, 1.88], [0.4, 2.04], [0.22, 2.12], [0.15, 2.16], [0.0001, 2.18]], 20), kit.shirt, { sx: 1.1, sz: 0.8 }),
      P(lathe([[0.0001, 0.78], [0.42, 0.78], [0.46, 0.86], [0.43, 1.1], [0.36, 1.2], [0.0001, 1.2]], 20), kit.shorts, { sx: 1.05, sz: 0.85 }),
      P(capsule(0.13, 0.2, 8), skin, { y: 2.2 }),
      P(ball(0.34), skin, { y: 2.5, sy: 1.08 }),
      P(ball(0.07), skin, { x: -0.33, y: 2.48 }),
      P(ball(0.07), skin, { x: 0.33, y: 2.48 }),
      P(ball(0.05), skin, { y: 2.45, z: 0.33 }),
      P(ball(0.052), "#17110d", { x: -0.125, y: 2.54, z: 0.3 }),
      P(ball(0.052), "#17110d", { x: 0.125, y: 2.54, z: 0.3 }),
      ...hairParts(def.hair[0], def.hair[1]),
    ]),
  );
  const armGeo = (band: boolean) => {
    const parts = [
      P(capsule(0.115, 0.42), kit.shirt, { y: -0.22 }),
      P(capsule(0.09, 0.4), skin, { y: -0.58 }),
      P(ball(0.1), skin, { y: -0.84 }),
    ];
    if (band) parts.push(P(new THREE.CylinderGeometry(0.135, 0.135, 0.13, 10), "#f3b94d", { y: -0.3 }));
    return keep(bake(parts));
  };
  const thigh = keep(bake([P(capsule(0.15, 0.3), skin, { y: -0.22 }), P(capsule(0.16, 0.18), kit.shorts, { y: -0.08 })]));
  const shin = keep(bake([P(capsule(0.115, 0.34), kit.socks, { y: -0.22 }), P(ball(0.14), boot, { y: -0.43, z: 0.07, sx: 1, sy: 0.7, sz: 1.5 })]));

  const dim = def.dim ?? 1;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: dim < 1, opacity: dim });
  const g = new THREE.Group();
  const b = new THREE.Group();
  g.add(b);
  b.add(new THREE.Mesh(body, mat));

  const arms: THREE.Group[] = [];
  const hips: THREE.Group[] = [];
  const knees: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const piv = new THREE.Group();
    piv.position.set(side * 0.58, 1.95, 0);
    piv.add(new THREE.Mesh(armGeo(def.captain && side === -1), mat));
    // standing: arms hang a little away from the body
    piv.rotation.set(0, 0, side * 0.08);
    b.add(piv);
    arms.push(piv);

    const hip = new THREE.Group();
    hip.position.set(side * 0.2, 0.92, 0);
    hip.add(new THREE.Mesh(thigh, mat));
    const knee = new THREE.Group();
    knee.position.set(0, -0.44, 0);
    knee.add(new THREE.Mesh(shin, mat));
    hip.add(knee);
    b.add(hip);
    hips.push(hip);
    knees.push(knee);
  }

  // a soft shadow, pushed a little away from the main floodlight (high, front right)
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 1.9),
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowTex, transparent: true, opacity: 0.42, depthWrite: false }),
  );
  blob.userData.shadow = true;
  blob.rotation.x = -Math.PI / 2;
  blob.position.set(-0.14, 0.03, -0.2);
  blob.scale.set(1.1, 1, 1);
  g.add(blob);
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.32, 36), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.05;
  ring.visible = false;
  g.add(ring);

  const hit = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 3, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  hit.position.y = 1.5;
  hit.userData.id = def.id;
  g.add(hit);

  // the armband on the grass: a gold ring under the captain, a thinner silver one under the vice
  let band: THREE.Mesh | null = null;
  if (def.captain || def.vice) {
    band = new THREE.Mesh(
      def.captain ? new THREE.RingGeometry(1.0, 1.16, 40) : new THREE.RingGeometry(1.02, 1.1, 40),
      new THREE.MeshBasicMaterial({ color: def.captain ? 0xf3b94d : 0xc9d3dc, transparent: true, opacity: def.captain ? 0.7 : 0.45, depthWrite: false, side: THREE.DoubleSide }),
    );
    band.userData.band = true;
    band.rotation.x = -Math.PI / 2;
    band.position.y = 0.045;
    g.add(band);
  }

  const disposables: { dispose(): void }[] = [];
  let wall: THREE.InstancedMesh | null = null;
  if (def.cleanSheet) {
    // thirty bricks in three courses round him, laid one at a time when he celebrates
    const brickGeo = new THREE.BoxGeometry(0.95, 0.36, 0.34);
    const brickMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true });
    wall = new THREE.InstancedMesh(brickGeo, brickMat, WALL_BRICKS);
    const tint = new THREE.Color();
    for (let i = 0; i < WALL_BRICKS; i++) wall.setColorAt(i, tint.setHSL(0.03 + (i % 3) * 0.008, 0.55, 0.38 + ((i * 7) % 5) * 0.025));
    wall.count = 0;
    wall.visible = false;
    wall.frustumCulled = false;
    g.add(wall);
    disposables.push(brickGeo, brickMat, wall);
  }

  const scale = scaleFor(def.cm);
  g.scale.setScalar(scale);
  g.position.set(def.x, 0.05, def.z);
  g.rotation.y = 0;
  return {
    g,
    ring,
    band,
    flash: null,
    hit,
    scale,
    def,
    owned,
    disposables,
    mat,
    joints: { body: b, armL: arms[0], armR: arms[1], hipL: hips[0], hipR: hips[1], kneeL: knees[0], kneeR: knees[1] },
    wall,
    anim: { queue: [], current: null, slide: null, pop: null, yaw: 0, fall: null },
    homeX: def.x,
    homeZ: def.z,
  };
}

export type StageHandle = {
  setPlayers(defs: FigureDef[]): void;
  /** Tapping a player: the camera glides to him and he celebrates; null glides back. */
  setSelected(id: number | null): void;
  /** A live event: the player plays that moment where he stands, with no selection and no camera move.
   * "busy": a moment is already playing (the caller may queue one). "refused": reduced motion, someone
   * is selected, or he is not a starter free to move (the caller should drop it). */
  celebrate(id: number, kind: MomentKind): "played" | "busy" | "refused";
  /** The ball going round the XI while nobody is selected; the players stay on their spots. */
  setAmbient(on: boolean): void;
  /** Everyone standing falls over and gets up again. False if there was nobody to fall (or reduced motion). */
  knockOver(): boolean;
  dispose(): void;
};

/** What the stage reports for the page (and the tests) to show. */
export type StageState = { focusId: number | null; celebrating: MomentKind | null; moving?: boolean };

/** The ways to play with the pitch: tap the ball, double-tap a player, shake the phone. */
export type PokeKind = "blast" | "juggle" | "shake";

export type StageOptions = {
  host: HTMLElement; // sized by CSS; the stage fills it
  tagLayer: HTMLElement; // holds one element per player, marked data-tag="<id>"
  onPick(id: number): void;
  onState?(state: StageState): void;
  onPass?(count: number): void; // how many passes so far; kept apart from onState so a pass does not re-render the page
  onPoke?(kind: PokeKind): void; // the person played with the pitch
  ambient?: boolean; // start with the passing on (default true)
  onSlow?(): void; // the device draws this stage too slowly (see src/lib/frameBudget.ts); called at most once
};

/** Create the scene on a canvas of its own (so a remount never reuses a lost context).
 * Throws if WebGL is unavailable or setup fails, so the caller can fall back to 2D. */
export function createStage(opts: StageOptions): StageHandle {
  const canvas = document.createElement("canvas");
  canvas.className = "absolute inset-0 block h-full w-full touch-manipulation"; // a double tap is ours, not a zoom
  canvas.setAttribute("aria-hidden", "true");
  opts.host.insertBefore(canvas, opts.host.firstChild);
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "low-power" });
    return setup(renderer, canvas, opts);
  } catch (e) {
    renderer?.dispose();
    renderer?.forceContextLoss();
    canvas.remove();
    throw e;
  }
}

function setup(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement, opts: StageOptions): StageHandle {
  const { host, tagLayer, onPick } = opts;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

  const scene = new THREE.Scene();
  const staticOwned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T) => (staticOwned.push(o), o);

  // a night sky glowing behind the far stand, fading to the dark of the stadium
  scene.background = own(new THREE.CanvasTexture(sharedSkyCanvas()));
  scene.fog = new THREE.Fog(0x0a1a14, 66, 130);
  const camera = new THREE.PerspectiveCamera(48, 0.8, 0.5, 160);
  const raycaster = new THREE.Raycaster();
  // floodlights: a cool key from the front right, a warm rim from behind that edges the kits
  scene.add(new THREE.HemisphereLight(0xe6f4ff, 0x1b3a2a, 0.95 * LIGHT));
  const sun = new THREE.DirectionalLight(0xf4f8ff, 0.68 * LIGHT);
  sun.position.set(8, 18, 12);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xffdcaa, 0.32 * LIGHT);
  rim.position.set(-7, 12, -18);
  scene.add(rim);

  const pitchTex = own(new THREE.CanvasTexture(sharedPitchCanvas()));
  pitchTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const shadowTex = own(new THREE.CanvasTexture(sharedShadowCanvas()));
  const pitch = new THREE.Mesh(own(new THREE.PlaneGeometry(22, 36)), own(new THREE.MeshLambertMaterial({ map: pitchTex })));
  pitch.rotation.x = -Math.PI / 2;
  scene.add(pitch);
  const apron = new THREE.Mesh(own(new THREE.PlaneGeometry(200, 200)), own(new THREE.MeshLambertMaterial({ color: 0x0c1f17 })));
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.03;
  scene.add(apron);

  let reduceMotion = false;
  try {
    reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {}

  // goals, nets and boards everywhere; empty stands where the device can take them
  const stadium = buildStadium(scene, own, {
    stands: !lowPowerDevice(typeof navigator === "undefined" ? undefined : (navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } })),
    reduceMotion,
  });
  let pushedIn = false; // the camera has pushed in on a live goal and should come back after it
  /** During a goal moment only the scorer's tag shows, so the low shot is not a pile of names. */
  function showMoment(id: number | null) {
    if (id == null) delete tagLayer.dataset.moment;
    else tagLayer.dataset.moment = String(id);
    tagLayer.querySelectorAll<HTMLElement>("[data-tag]").forEach((el) => el.toggleAttribute("data-star", id != null && el.dataset.tag === String(id)));
  }
  showMoment(null); // the tag layer outlives a stage: never start with an old moment left on it

  // The camera: where it is now, and a glide to somewhere else. fov is for a stage 0.8 wide per
  // 1 high, widened or narrowed to the real shape.
  const cam: Shot = { pos: [...BROADCAST.pos], look: [...BROADCAST.look], fov: BROADCAST.fov };
  let glide: { from: Shot; to: Shot; t: number } | null = null;
  const lookAt = new THREE.Vector3();
  function applyCamera() {
    camera.fov = ((2 * Math.atan((Math.tan((cam.fov * Math.PI) / 360) * 0.8) / Math.min(camera.aspect, 1))) * 180) / Math.PI;
    camera.position.fromArray(cam.pos);
    camera.lookAt(lookAt.fromArray(cam.look));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
  function goTo(shot: Shot) {
    if (reduceMotion) {
      cam.pos = [...shot.pos];
      cam.look = [...shot.look];
      cam.fov = shot.fov;
      glide = null;
      applyCamera();
      draw();
      return;
    }
    glide = { from: { pos: [...cam.pos], look: [...cam.look], fov: cam.fov }, to: shot, t: 0 };
    draw();
  }

  let figures: Figure[] = [];
  let clock = 0;
  let selected: number | null = null;
  let size = { w: 0, h: 0 };
  let raf = 0;
  let lastTs = 0;
  let ambientOnly = false;
  let disposed = false;
  let celebrating: MomentKind | null = null;
  let moving = false; // players are running on or off (a new lineup is settling)
  let reported = { focusId: null as number | null, celebrating: null as MomentKind | null, moving: false };
  const report = () => {
    // the page re-renders on this, so only say so when something it shows has changed
    if (reported.focusId === selected && reported.celebrating === celebrating && reported.moving === moving) return;
    reported = { focusId: selected, celebrating, moving };
    opts.onState?.({ focusId: selected, celebrating, moving });
  };

  /* players leaving the XI (a transfer, another week's lineup): they jog off to the nearer touchline */
  let leaving: { f: Figure; fromX: number; fromZ: number; toX: number; t: number; dur: number }[] = [];
  const TOUCHLINE = 13.5; // just past the side of the 22-wide pitch
  const RUN_SPEED = 7.5; // units a second, a brisk jog at this scale
  const LEAVE_DRIFT = 3.4; // how far upfield a man going off drifts, so he clears the man coming on
  const sideOf = (x: number) => (x < 0 ? -1 : 1);

  /* ambient passing: the ball goes round the starting eleven, who stay where they are. */
  let ambient = opts.ambient !== false && !reduceMotion;
  let passes = 0;
  // `wait` is how long he keeps it before the wind-up; `rest` is where the ball came to rest after his
  // first touch (null for the first pass of a spell, which starts at his feet)
  type Pass = {
    from: Figure; to: Figure; phase: "hold" | "fly"; t: number; legT: number; dur: number; last: number | null;
    wait: number; rest: { x: number; z: number } | null;
  };
  let pass: Pass | null = null;
  let loose: Loose | null = null; // the ball after someone blasted it, until the nearest man collects it
  // a kicker's leg keeps swinging through and settles for a moment after the ball has gone
  let settling: { f: Figure; t: number }[] = [];
  let ball: THREE.Mesh | null = null;
  const spotOf = (f: Figure): Spot => ({ id: f.def.id, x: f.homeX, z: f.homeZ });
  function ensureBall(): THREE.Mesh {
    if (ball) return ball;
    const geo = new THREE.IcosahedronGeometry(0.36, 1).toNonIndexed();
    const n = geo.attributes.position.count / 3;
    const col = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const dark = i % 5 === 0 ? 0.12 : 0.95;
      for (let k = 0; k < 9; k++) col[i * 9 + k] = dark;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    ball = new THREE.Mesh(own(geo), own(new THREE.MeshLambertMaterial({ vertexColors: true })));
    ball.visible = false;
    scene.add(ball);
    ballShade = new THREE.Mesh(
      own(new THREE.PlaneGeometry(1.1, 1.1)),
      own(new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowTex, transparent: true, opacity: 0.5, depthWrite: false })),
    );
    ballShade.rotation.x = -Math.PI / 2;
    ballShade.visible = false;
    scene.add(ballShade);
    return ball;
  }
  let ballShade: THREE.Mesh | null = null;
  /** The ball's shadow follows it on the grass, shrinking and fading as a long pass lifts it. */
  function syncBallShade() {
    if (!ball || !ballShade) return;
    ballShade.visible = ball.visible;
    if (!ball.visible) return;
    const sh = ballShadow(ball.position.y);
    ballShade.position.set(ball.position.x - 0.08, 0.035, ball.position.z - 0.1);
    ballShade.scale.setScalar(sh.scale);
    (ballShade.material as THREE.MeshBasicMaterial).opacity = sh.opacity;
  }
  const legReset = (f: Figure) => {
    f.joints.hipR.rotation.x = 0;
    f.joints.kneeR.rotation.x = 0;
  };
  /** Stand everyone square again and put the ball away (when a player is picked, or passing is switched off). */
  function stopPassing() {
    if (pass) legReset(pass.from);
    for (const s of settling) legReset(s.f);
    settling = [];
    pass = null;
    loose = null;
    if (ball) ball.visible = false;
    syncBallShade();
    for (const f of figures) {
      f.anim.yaw = 0;
      if (!f.anim.current && !f.anim.slide && !f.anim.fall) f.g.rotation.y = 0;
    }
  }
  const xi = () => figures.filter((f) => !f.def.sentOff && !f.anim.slide && f.anim.pop == null && !f.anim.fall);
  /** `wait` is extra time he keeps the ball before the wind-up (a receiver may hold it a moment first);
   * `rest` is where the ball is when he starts. */
  function startPass(from: Figure, last: number | null, wait = 0, rest: { x: number; z: number } | null = null): boolean {
    const pool = xi();
    if (pool.length < 3) return false;
    const to = nextReceiver(pool.map(spotOf), from.def.id, last, Math.random);
    const target = to && pool.find((f) => f.def.id === to.id);
    if (!target) return false;
    settling = settling.filter((s) => s.f !== from);
    pass = {
      from,
      to: target,
      phase: "hold",
      t: -wait,
      legT: -wait,
      dur: passSeconds(Math.hypot(from.homeX - target.homeX, from.homeZ - target.homeZ)),
      last,
      wait,
      rest,
    };
    return true;
  }
  /** The ball follows whoever is doing keepy-uppies. */
  function stepKeepyUppies(): boolean {
    const f = figures.find((x) => x.anim.current?.kind === "juggle");
    if (!f) return false;
    const at = juggleBall(Math.max(0, f.anim.current!.t));
    const b = ensureBall();
    b.visible = true;
    b.position.set(f.homeX + at.x * f.scale, Math.max(BALL_REST_Y, at.y * f.scale), f.homeZ + at.z * f.scale);
    b.rotation.x += 0.12;
    syncBallShade();
    return true;
  }
  const canFall = (f: Figure) => !f.def.sentOff && !f.anim.current && !f.anim.slide && f.anim.pop == null && !f.anim.fall;
  /** The blasted ball: it bounces about, flattens whoever is in its way, then the nearest man takes it. */
  function stepBlast(dt: number): boolean {
    const b = ensureBall();
    loose = stepLoose(loose!, dt);
    const hit = figures.find((f) => canFall(f) && knocks(loose!, f.homeX, f.homeZ));
    if (hit) {
      hit.anim.fall = { t: 0, yaw: fallYaw(loose.vx, loose.vz) };
      loose = { ...loose, vx: loose.vx * -0.3, vz: loose.vz * 0.55, vy: 5 }; // and it spins off him
    }
    b.visible = true;
    b.position.set(loose.x, loose.y, loose.z);
    b.rotation.x += loose.vz * dt * 1.6;
    b.rotation.z -= loose.vx * dt * 1.6;
    syncBallShade();
    if (looseDone(loose) && !figures.some((f) => f.anim.fall)) {
      const rest = { x: loose.x, z: loose.z };
      loose = null;
      const near = xi().sort((p, q) => Math.hypot(p.homeX - rest.x, p.homeZ - rest.z) - Math.hypot(q.homeX - rest.x, q.homeZ - rest.z))[0];
      // it rolls to him before he plays it on
      if (near) startPass(near, null, Math.max(0.3, Math.hypot(near.homeX - rest.x, near.homeZ - rest.z) / 7), rest);
    }
    return true;
  }
  /** Advance the passing by dt. Returns true while it is running. */
  function stepPassing(dt: number): boolean {
    if (stepKeepyUppies()) return true;
    if (loose) return stepBlast(dt);
    if (!ambient || selected != null || celebrating !== null || figures.length === 0 || figures.some((f) => f.anim.current || f.anim.fall)) {
      if (pass || settling.length || ball?.visible) stopPassing();
      return false;
    }
    if (!pass) {
      const pool = xi();
      if (!pool.length || !startPass(pool[Math.floor(Math.random() * pool.length)], null)) return false;
    }
    const cur = pass!;
    const b = ensureBall();
    b.visible = true;
    const dir = Math.atan2(cur.to.homeX - cur.from.homeX, cur.to.homeZ - cur.from.homeZ);
    const startX = cur.from.homeX + Math.sin(dir) * 0.8;
    const startZ = cur.from.homeZ + Math.cos(dir) * 0.8;
    const endX = cur.to.homeX - Math.sin(dir) * 0.8;
    const endZ = cur.to.homeZ - Math.cos(dir) * 0.8;
    cur.t += dt;
    if (cur.phase === "hold") {
      cur.legT = cur.t; // the wind-up runs with the hold, so the foot meets the ball as it is released
      // his first touch sets the ball where he'll kick it from, rather than it jumping there
      const set = cur.rest
        ? setBall(cur.rest, { x: startX, z: startZ }, (cur.t + cur.wait) / Math.max(0.01, cur.wait + KICK_AT * 0.6))
        : { x: startX, z: startZ };
      b.position.set(set.x, BALL_REST_Y, set.z);
      if (cur.rest) b.rotation.x += dt * 3;
      if (cur.t >= KICK_AT) {
        cur.phase = "fly";
        cur.t = 0;
        cur.legT = KICK_AT;
      }
    } else {
      cur.legT += dt;
      const p = cur.t / cur.dur;
      const at = ballAt({ x: startX, z: startZ }, { x: endX, z: endZ }, p);
      b.position.set(at.x, at.y, at.z);
      b.rotation.x += dt * 9 * (1.6 - p); // spins less as it slows
      if (p >= 1) {
        const next = cur.to;
        passes += 1;
        opts.onPass?.(passes);
        settling.push({ f: cur.from, t: cur.legT });
        pass = null;
        startPass(next, cur.from.def.id, receiveHold(Math.random), { x: endX, z: endZ });
      }
    }
    // before his wind-up a receiver is still cushioning the ball; then the kick
    const holder = pass ?? cur;
    const leg = holder.legT < 0 ? cushionLeg(holder.legT + holder.wait, Math.min(0.3, holder.wait)) : kickLeg(holder.legT);
    holder.from.joints.hipR.rotation.x = leg.hip;
    holder.from.joints.kneeR.rotation.x = leg.knee;
    // legs of men who have just kicked finish their swing
    for (const s of settling) {
      s.t += dt;
      const l = kickLeg(s.t);
      s.f.joints.hipR.rotation.x = l.hip;
      s.f.joints.kneeR.rotation.x = l.knee;
    }
    settling = settling.filter((s) => {
      if (s.t > KICK_AT + 0.5) {
        legReset(s.f);
        return false;
      }
      return true;
    });
    // he who has the ball looks at the man he is passing to; the receiver watches it come
    const now = pass ?? cur;
    for (const f of figures) {
      if (f.anim.current || f.anim.slide) continue;
      let want = 0;
      if (f === now.from) want = facing(spotOf(f), spotOf(now.to));
      else if (f === now.to && now.phase === "fly") want = facing(spotOf(f), { x: b.position.x, z: b.position.z });
      f.anim.yaw += (want - f.anim.yaw) * Math.min(1, 9 * dt);
      f.g.rotation.y = f.anim.yaw;
    }
    syncBallShade();
    return true;
  }

  /* confetti: one Points object, reused */
  const CONFETTI = 90;
  let confetti: { pts: THREE.Points; vel: Float32Array; life: Float32Array; pos: Float32Array; col: Float32Array } | null = null;
  function burst(x: number, y: number, z: number) {
    if (reduceMotion) return;
    if (!confetti) {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(CONFETTI * 3);
      const col = new Float32Array(CONFETTI * 3);
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      const pts = new THREE.Points(own(geo), own(new THREE.PointsMaterial({ size: 0.4, vertexColors: true, transparent: true, depthWrite: false })));
      pts.frustumCulled = false;
      scene.add(pts);
      confetti = { pts, vel: new Float32Array(CONFETTI * 3), life: new Float32Array(CONFETTI), pos, col };
    }
    const palette = [[0.21, 0.88, 0.64], [0.95, 0.73, 0.3], [1, 1, 1], [0.5, 0.77, 0.94]];
    for (let i = 0; i < CONFETTI; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 5;
      confetti.pos.set([x, y, z], i * 3);
      confetti.vel.set([Math.cos(a) * sp, 5 + Math.random() * 4, Math.sin(a) * sp], i * 3);
      confetti.life[i] = 1.6 + Math.random() * 0.8;
      confetti.col.set(palette[i % palette.length], i * 3);
    }
  }
  function stepConfetti(dt: number): boolean {
    if (!confetti) return false;
    let alive = false;
    for (let i = 0; i < CONFETTI; i++) {
      if (confetti.life[i] <= 0) {
        confetti.pos[i * 3 + 1] = -100;
        continue;
      }
      alive = true;
      confetti.life[i] -= dt;
      confetti.vel[i * 3 + 1] -= 14 * dt;
      for (let k = 0; k < 3; k++) confetti.pos[i * 3 + k] += confetti.vel[i * 3 + k] * dt;
    }
    confetti.pts.geometry.attributes.position.needsUpdate = true;
    confetti.pts.geometry.attributes.color.needsUpdate = true;
    return alive;
  }

  const brickMatrix = new THREE.Matrix4();
  const brickPos = new THREE.Vector3();
  const brickQuat = new THREE.Quaternion();
  const brickEuler = new THREE.Euler();
  const brickOne = new THREE.Vector3(1, 1, 1);

  /** Put a figure's joints in a pose, on top of its standing pose (arms a little out). */
  function applyPose(f: Figure, pose: Pose) {
    const j = f.joints;
    j.body.position.y = pose.bodyY;
    j.body.rotation.x = pose.bodyRx;
    j.armL.rotation.set(pose.armL.x, 0, -0.08 + pose.armL.z);
    j.armR.rotation.set(pose.armR.x, 0, 0.08 + pose.armR.z);
    j.hipL.rotation.set(pose.hipL.x, 0, pose.hipL.z);
    j.hipR.rotation.set(pose.hipR.x, 0, pose.hipR.z);
    j.kneeL.rotation.x = pose.kneeLx;
    j.kneeR.rotation.x = pose.kneeRx;
    f.g.position.set(f.homeX, 0.05, f.homeZ + pose.dz);
    f.g.rotation.y = pose.yaw;
    if (f.wall) {
      const w = f.wall;
      const on = pose.bricks > 0.01 && pose.wallFade > 0.01;
      w.visible = on;
      if (on) {
        const whole = Math.floor(pose.bricks);
        w.count = Math.min(WALL_BRICKS, Math.ceil(pose.bricks));
        for (let i = 0; i < w.count; i++) {
          const drop = i === whole ? 1 - (pose.bricks - whole) : 0; // the newest brick is still dropping in
          const course = Math.floor(i / WALL_PER_COURSE);
          const a = (((i % WALL_PER_COURSE) + (course % 2) * 0.5) / WALL_PER_COURSE) * Math.PI * 2;
          brickMatrix.compose(
            brickPos.set(Math.cos(a) * 1.55, 0.18 + course * 0.37 + drop * 1.4 - (1 - pose.wallFade) * 0.6, Math.sin(a) * 1.55),
            brickQuat.setFromEuler(brickEuler.set(0, -a - Math.PI / 2, 0)),
            brickOne,
          );
          w.setMatrixAt(i, brickMatrix);
        }
        w.instanceMatrix.needsUpdate = true;
        (w.material as THREE.MeshLambertMaterial).opacity = pose.wallFade;
      }
    }
  }
  const restPose = (f: Figure) => {
    f.anim.yaw = 0;
    applyPose(f, restingPose());
  };

  function startNext(f: Figure, delay = 0) {
    const kind = f.anim.queue.shift();
    f.anim.current = kind ? { kind, t: -delay, burst: false } : null;
    const now = f.anim.current?.kind ?? null;
    if (now !== celebrating) {
      celebrating = now;
      report();
    }
  }

  /** Advance every animation by dt. Returns 0 when nothing moves, 1 while only the ambient
   * passing runs (the loop may take it easy), 2 while something else is moving. */
  function update(dt: number): 0 | 1 | 2 {
    let active = false;
    if (glide) {
      glide.t += dt;
      const k = ease(glide.t / GLIDE_SECONDS);
      for (let i = 0; i < 3; i++) {
        cam.pos[i] = glide.from.pos[i] + (glide.to.pos[i] - glide.from.pos[i]) * k;
        cam.look[i] = glide.from.look[i] + (glide.to.look[i] - glide.from.look[i]) * k;
      }
      cam.fov = glide.from.fov + (glide.to.fov - glide.from.fov) * k;
      applyCamera();
      if (glide.t >= GLIDE_SECONDS) glide = null;
      else active = true;
    }
    for (const f of figures) {
      const a = f.anim;
      // arriving or gliding to a new spot (another gameweek's lineup)
      if (a.pop != null) {
        a.pop += dt;
        const k = ease(a.pop / 0.45);
        f.g.scale.setScalar(Math.max(0.001, f.scale * k));
        if (a.pop >= 0.45) {
          a.pop = null;
          f.g.scale.setScalar(f.scale);
        } else active = true;
      }
      if (a.slide) {
        a.slide.t += dt;
        const k = a.slide.run || a.slide.walk ? Math.min(1, a.slide.t / a.slide.dur) : ease(a.slide.t / a.slide.dur);
        const x = a.slide.fromX + (f.homeX - a.slide.fromX) * k;
        const z = a.slide.fromZ + (f.homeZ - a.slide.fromZ) * k;
        f.g.position.set(x, 0.05, z);
        const walk = !!a.slide.walk;
        const phase = a.slide.t * (walk ? 6 : 11);
        const stride = walk ? 0.35 : 0.6;
        const moving = k < 1;
        const j = f.joints;
        if (moving && a.slide.run) {
          // running on: face the way he runs, turning back to the front over the last strides
          const head = Math.atan2(f.homeX - a.slide.fromX, f.homeZ - a.slide.fromZ);
          f.g.rotation.y = head * Math.min(1, (1 - k) * 4);
        }
        if (moving) {
          j.hipL.rotation.x = Math.sin(phase) * stride;
          j.hipR.rotation.x = -Math.sin(phase) * stride;
          j.kneeL.rotation.x = Math.max(0, Math.cos(phase)) * stride * 1.15;
          j.kneeR.rotation.x = Math.max(0, -Math.cos(phase)) * stride * 1.15;
        }
        if (moving && walk) {
          f.g.rotation.y = Math.atan2(f.homeX - a.slide.fromX, f.homeZ - a.slide.fromZ);
          j.body.rotation.x = 0.22; // head down
        }
        if (!moving) {
          if (a.slide.run) f.g.rotation.y = a.yaw;
          if (walk) {
            f.g.rotation.y = 0;
            j.body.rotation.x = 0;
          }
          a.slide = null;
          if (!a.current) restPose(f); // back to standing
          f.g.position.set(f.homeX, 0.05, f.homeZ);
        } else active = true;
      }
      if (a.fall) {
        a.fall.t += dt;
        if (a.fall.t >= FALL_SECONDS) {
          a.fall = null;
          restPose(f);
        } else if (a.fall.t >= 0) applyPose(f, fallPose(a.fall.t, a.fall.yaw));
        active = true;
      }
      if (a.current) {
        const cur = a.current;
        cur.t += dt;
        const len = cur.kind === "juggle" ? JUGGLE_SECONDS : momentSeconds(cur.kind);
        if (cur.t < 0) {
          active = true; // waiting for the camera to arrive
        } else if (cur.t >= len) {
          restPose(f);
          startNext(f, 0.2);
          if (!a.current) {
            // finished: nothing left to play for this player
            if (celebrating !== null) {
              celebrating = null;
              report();
            }
          }
        } else {
          const raw = cur.kind === "goal" ? goalPose(cur.t, f.def.goals ?? 1) : cur.kind === "juggle" ? jugglePose(cur.t) : cleanSheetPose(cur.t);
          // ease out of the resting pose over the first moments
          applyPose(f, blend(restingPose(), raw, clamp01(cur.t / 0.15)));
          if (raw.burst && !cur.burst) {
            cur.burst = true;
            burst(f.g.position.x, 3 * f.scale, f.g.position.z);
          }
          active = true;
        }
      }
    }
    clock += dt;
    for (const f of figures) {
      if (!f.band) continue;
      const m = f.band.material as THREE.MeshBasicMaterial;
      if (f.flash != null) {
        // a new captain: the ring drops in large and bright, then settles to its usual glow
        f.flash += dt;
        const k = ease(Math.min(1, f.flash / 0.9));
        f.band.scale.setScalar(1.7 - 0.7 * k);
        m.opacity = 1 - 0.3 * k;
        if (f.flash >= 0.9) {
          f.flash = null;
          f.band.scale.setScalar(1);
        } else active = true;
      } else if (f.def.captain) {
        m.opacity = 0.62 + 0.1 * Math.sin(clock * 2.4); // a slow breath while the scene is moving anyway
      }
    }
    for (const l of leaving) {
      l.t += dt;
      const k = Math.min(1, l.t / l.dur);
      // he goes off on a slight diagonal, upfield, so he passes beside the man coming on, not through him
      const z = l.fromZ - LEAVE_DRIFT * k;
      l.f.g.position.set(l.fromX + (l.toX - l.fromX) * k, 0.05, z);
      l.f.g.rotation.y = Math.atan2(l.toX - l.fromX, -LEAVE_DRIFT);
      const phase = l.t * 11;
      const j = l.f.joints;
      j.hipL.rotation.x = Math.sin(phase) * 0.6;
      j.hipR.rotation.x = -Math.sin(phase) * 0.6;
      j.kneeL.rotation.x = Math.max(0, Math.cos(phase)) * 0.7;
      j.kneeR.rotation.x = Math.max(0, -Math.cos(phase)) * 0.7;
      // everything about him fades together: body, shadow and any ring
      const fade = 1 - clamp01((k - 0.55) / 0.45);
      l.f.g.traverse((o) => {
        const m = (o as THREE.Mesh).material as (THREE.Material & { opacity: number; userData: { base?: number } }) | undefined;
        if (!m || o === l.f.hit) return;
        if (m.userData.base == null) m.userData.base = m.opacity;
        m.transparent = true;
        m.opacity = m.userData.base * fade;
      });
    }
    if (leaving.some((l) => l.t >= l.dur)) {
      for (const l of leaving.filter((x) => x.t >= x.dur)) disposeFigure(l.f);
      leaving = leaving.filter((l) => l.t < l.dur);
    }
    if (leaving.length) active = true;
    const nowMoving = leaving.length > 0 || figures.some((f) => f.anim.slide || f.anim.pop != null);
    if (nowMoving !== moving) {
      moving = nowMoving;
      report();
    }
    if (stadium.step(dt)) active = true;
    if (pushedIn && celebrating === null && selected == null) {
      pushedIn = false;
      showMoment(null);
      goTo(BROADCAST);
      active = true;
    }
    if (stepConfetti(dt)) active = true;
    const passing = stepPassing(dt);
    return active || loose ? 2 : passing ? 1 : 0;
  }

  // The browser tests set window.__gafferSkipFrameCheck: CI's Chrome draws WebGL in software, slower
  // than any phone, and the 3D tests need the 3D pitch to stay up. The test of the check itself unsets it.
  const budget = (window as Window & { __gafferSkipFrameCheck?: boolean }).__gafferSkipFrameCheck
    ? null
    : new FrameBudget(performance.now());
  function frame(ts: number) {
    raf = 0;
    if (disposed || !size.w) return;
    // while only the ball is going round, 30 frames a second is plenty and saves the battery
    if (ambientOnly && lastTs && ts - lastTs < 30) {
      raf = requestAnimationFrame(frame);
      return;
    }
    if (lastTs && budget) {
      const verdict = budget.record(ts - lastTs, ts);
      if (verdict?.slow) opts.onSlow?.();
    }
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 1 / 60;
    lastTs = ts;
    const state = update(dt);
    ambientOnly = state === 1;
    renderer.render(scene, camera);
    if (!budget) {
      // the browser tests tap the ball, so they need to know where it is
      const at = ball?.visible ? px(ball.position.x, ball.position.y, ball.position.z) : null;
      canvas.dataset.ball = at ? `${Math.round(at[0])},${Math.round(at[1])}` : "";
    }
    placeTags();
    if (state > 0 && !document.hidden) raf = requestAnimationFrame(frame);
    else {
      lastTs = 0;
      ambientOnly = false;
    }
  }
  const draw = () => {
    if (!raf && !disposed) raf = requestAnimationFrame(frame);
  };
  const onVisible = () => {
    if (!document.hidden) draw();
  };
  document.addEventListener("visibilitychange", onVisible);

  const tmp = new THREE.Vector3();
  /** Screen position of a point, and whether it is inside (or just outside) the frame. */
  const px = (x: number, y: number, z: number): [number, number, boolean] => {
    tmp.set(x, y, z).project(camera);
    const inFrame = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
    return [(tmp.x * 0.5 + 0.5) * size.w, (-tmp.y * 0.5 + 0.5) * size.h, inFrame];
  };

  const tagState: TagState = { tier: 0, memory: new Map() };
  function placeTags() {
    const items: (TagItem & { el: HTMLElement })[] = [];
    for (const f of figures) {
      const el = tagLayer.querySelector<HTMLElement>(`[data-tag="${f.def.id}"]`);
      if (!el) continue;
      const [x, y, inFrame] = px(f.g.position.x, f.g.position.y + 3.05 * f.scale, f.g.position.z);
      // a player outside the close-up is not drawn; his tag is made invisible (still reachable by keyboard)
      el.toggleAttribute("data-pitch-off", !inFrame);
      if (inFrame) {
        const [, feet] = px(f.g.position.x, f.g.position.y, f.g.position.z);
        const half = Math.max(8, (feet - y) * 0.2);
        items.push({ el, key: String(f.def.id), x, y, w: el.offsetWidth || 60, h: el.offsetHeight || 26, figure: { l: x - half, r: x + half, t: y, b: feet } });
      }
    }
    // tags side by side on one line spread apart first, so each stays close to its own player
    const lo = (it: { w: number }) => it.w / 2 + 3;
    const clampX = (it: { x: number; w: number }) => {
      it.x = Math.min(size.w - lo(it), Math.max(lo(it), it.x));
    };
    const byX = [...items].sort((a, b) => a.x - b.x);
    const gap = (l: (typeof byX)[number], r: (typeof byX)[number]) => (l.w + r.w) / 2 + 2 - (r.x - l.x);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 1; i < byX.length; i++) {
        const l = byX[i - 1];
        const r = byX[i];
        if (Math.abs(l.y - r.y) > 20) continue;
        const overlap = gap(l, r);
        if (overlap > 0) {
          l.x -= overlap / 2;
          r.x += overlap / 2;
        }
      }
      byX.forEach(clampX);
    }
    // whatever is still touching (squeezed against an edge): push along, then back from the other edge
    for (let i = 1; i < byX.length; i++) {
      if (Math.abs(byX[i - 1].y - byX[i].y) <= 20 && gap(byX[i - 1], byX[i]) > 0) byX[i].x += gap(byX[i - 1], byX[i]);
    }
    for (let i = byX.length - 2; i >= 0; i--) {
      if (Math.abs(byX[i + 1].y - byX[i].y) <= 20 && gap(byX[i], byX[i + 1]) > 0) byX[i].x -= gap(byX[i], byX[i + 1]);
    }
    byX.forEach(clampX);
    // lowest on screen first; anything still sitting on top of a tag below it is lifted clear
    items.sort((a, b) => b.y - a.y);
    const preLift = items.map((it) => ({ x: it.x, y: it.y }));
    for (let i = 1; i < items.length; i++) {
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (let j = 0; j < i; j++) {
          if (Math.abs(items[i].x - items[j].x) < (items[i].w + items[j].w) / 2 - 2 && Math.abs(items[i].y - items[j].y) < Math.max(26, items[j].h + 1)) {
            items[i].y = items[j].y - Math.max(26, items[j].h + 1);
            moved = true;
          }
        }
        if (!moved) break;
      }
    }
    // a lift that ran out of room (the far rows pile up against the top of a narrow pitch) is not used:
    // the layout below starts from where the tags were before it and finds each one a spot nearby
    const outOfRoom = items.some((it) => it.y < it.h + 1);
    if (outOfRoom) items.forEach((it, i) => ((it.x = preLift[i].x), (it.y = preLift[i].y)));
    for (const it of items) {
      clampX(it); // the vertical lift above can only have moved y, but keep a wide name at the edge in frame
      it.y = Math.max(it.h + 1, it.y); // and a lifted tag never rises out of the top (the keeper's)
    }
    // Whatever the earlier passes left touching is cleared by the least move. If a tag still cannot be
    // cleared close to its player, every tag goes smaller (shorter name, then number only) and it is tried again.
    const home = items.map((it) => ({ x: it.x, y: it.y }));
    fitTags(items, home, size.w, size.h, tagState, (tier) => {
      for (const it of items) {
        if (tier) it.el.dataset.tagSize = tier === 1 ? "sm" : "xs";
        else delete it.el.dataset.tagSize;
        it.w = it.el.offsetWidth || it.w; // measured again: the size just changed
        it.h = it.el.offsetHeight || it.h;
      }
    });
    for (const it of items) {
      it.el.style.transform = `translate(${Math.round(it.x)}px,${Math.round(it.y)}px) translate(-50%,-100%)`;
      it.el.dataset.placed = "";
    }
    // Paint order: a tag higher on screen paints over the ones below it. Tags never overlap once
    // placed; only the live pitch's opponent chip hangs below its tag, and in page order the next
    // row painted over it, hiding part of the club code at 360px (#222).
    // A tag with a points float rising out of it, the selected one and the focused one go above all
    // of them (Pitch3D's !z-[200] classes): the +6 must clear the row above, the ring and outline the edge.
    [...items]
      .sort((a, b) => b.y - a.y)
      .forEach((it, i) => (it.el.style.zIndex = String(i + 1)));
  }

  function resize() {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h || (w === size.w && h === size.h)) return;
    size = { w, h };
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    applyCamera();
    draw();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();
  // shown by the Team tab's Now/Next switch: the camera settles in from high and wide
  if (!reduceMotion && justSwitched()) {
    cam.pos = [...SWEEP_FROM.pos];
    cam.look = [...SWEEP_FROM.look];
    cam.fov = SWEEP_FROM.fov;
    applyCamera();
    goTo(BROADCAST);
  }

  /** Two taps in the same place: keepy-uppies. The first tap still selects him at once, so nothing waits
   * to see whether a second one is coming. */
  function juggle(id: number) {
    const f = figures.find((x) => x.def.id === id);
    if (!f || f.def.sentOff || f.anim.slide || f.anim.pop != null) return;
    for (const o of figures) {
      if (o.anim.current) restPose(o);
      o.anim.current = null;
      o.anim.queue = [];
    }
    f.anim.fall = null;
    if (pushedIn) {
      pushedIn = false;
      showMoment(null);
    }
    stopPassing();
    f.anim.queue = ["juggle"];
    startNext(f, glide ? 0.35 : 0);
    opts.onPoke?.("juggle");
    draw();
  }
  let lastTap: { id: number; at: number; x: number; y: number } | null = null;
  const DOUBLE_TAP_MS = 380;
  const onClick = (e: MouseEvent) => {
    const again = lastTap;
    lastTap = null;
    if (!reduceMotion && again && e.timeStamp - again.at < DOUBLE_TAP_MS && Math.hypot(e.clientX - again.x, e.clientY - again.y) < 30) {
      juggle(again.id);
      return;
    }
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(figures.map((f) => f.hit), false)[0];
    if (!reduceMotion && ball?.visible && !loose && celebrating === null && selected == null) {
      const [bx, by] = px(ball.position.x, ball.position.y, ball.position.z);
      const dx = bx - (e.clientX - r.left);
      const dy = by - (e.clientY - r.top);
      // generous in open grass; at a player's feet it has to be the ball itself, or it means him
      if (Math.hypot(dx, dy) < (hit ? 11 : 26)) {
        const at = { x: ball.position.x, y: ball.position.y, z: ball.position.z };
        stopPassing();
        loose = blastFrom(at, dx, dy);
        opts.onPoke?.("blast");
        draw();
        return;
      }
    }
    if (!hit) return;
    const id = hit.object.userData.id as number;
    lastTap = { id, at: e.timeStamp, x: e.clientX, y: e.clientY };
    onPick(id);
  };
  canvas.addEventListener("click", onClick);
  // a phone can drop the GL context in the background; draw again when it returns
  canvas.addEventListener("webglcontextrestored", draw);

  function disposeFigure(f: Figure) {
    {
      scene.remove(f.g);
      f.owned.forEach((g) => g.dispose());
      f.disposables.forEach((d) => d.dispose());
      f.mat.dispose();
      f.g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && (m === f.ring || m === f.hit || m.userData.shadow || m.userData.band)) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
    }
  }
  function clearFigures() {
    for (const f of figures) disposeFigure(f);
    figures = [];
  }

  return {
    setPlayers(defs) {
      const before = new Map(figures.map((f) => [f.def.id, { x: f.g.position.x, z: f.g.position.z, homeX: f.homeX, homeZ: f.homeZ, anim: f.anim }]));
      const wasCaptain = figures.find((f) => f.def.captain)?.def.id ?? null;
      const wasFlashing = new Map(figures.filter((f) => f.flash != null).map((f) => [f.def.id, f.flash!]));
      // a live update rebuilds the figures; keep the ball going round across it
      const saved = pass && { fromId: pass.from.def.id, toId: pass.to.def.id, phase: pass.phase, t: pass.t, legT: pass.legT, dur: pass.dur, last: pass.last, wait: pass.wait, rest: pass.rest };
      const settlingIds = settling.map((s) => ({ id: s.f.def.id, t: s.t }));
      // starters who are not in the new lineup jog off rather than vanish (not on the first draw)
      const nextIds = new Set(defs.map((d) => d.id));
      const goers = before.size > 0 && !reduceMotion ? figures.filter((f) => !nextIds.has(f.def.id)) : [];
      for (const f of goers) {
        if (pass && (pass.from === f || pass.to === f)) stopPassing();
        restPose(f);
        f.anim.pop = null;
        f.g.scale.setScalar(f.scale);
        f.ring.visible = false;
        const x = f.g.position.x;
        const toX = sideOf(x) * TOUCHLINE;
        leaving.push({ f, fromX: x, fromZ: f.g.position.z, toX, t: 0, dur: Math.max(0.9, Math.abs(toX - x) / RUN_SPEED) });
      }
      figures = figures.filter((f) => !goers.includes(f));
      clearFigures();
      figures = defs.map((d) => buildFigure(d, shadowTex));
      for (const f of figures) {
        if (!f.band) continue;
        // the armband moved to someone else: his ring flashes in (not on the first draw)
        if (f.def.captain && before.size > 0 && wasCaptain != null && wasCaptain !== f.def.id && !reduceMotion) f.flash = 0;
        else if (wasFlashing.has(f.def.id)) f.flash = wasFlashing.get(f.def.id)!;
      }
      for (const f of figures) {
        f.ring.visible = f.def.id === selected;
        const prev = before.get(f.def.id);
        if (prev) {
          f.anim.queue = prev.anim.queue;
          f.anim.current = prev.anim.current;
          f.anim.yaw = prev.anim.yaw;
          f.anim.fall = prev.anim.fall;
          f.g.rotation.y = prev.anim.yaw;
          // a different lineup (another gameweek): glide from where he stood
          const moved = Math.abs(prev.homeX - f.homeX) > 0.05 || Math.abs(prev.homeZ - f.homeZ) > 0.05;
          if (!moved && prev.anim.slide && !reduceMotion) {
            // still running on or walking off (a live poll rebuilt the figures): he carries on from where he is
            f.anim.slide = { ...prev.anim.slide };
            f.g.position.set(prev.x, 0.05, prev.z);
          } else if (moved && !reduceMotion && f.def.sentOff) {
            // a red card: a slow walk off, head down
            f.anim.slide = { fromX: prev.x, fromZ: prev.z, t: 0, dur: Math.max(1.6, Math.hypot(f.homeX - prev.x, f.homeZ - prev.z) / 2.4), walk: true };
            f.g.position.set(prev.x, 0.05, prev.z);
          } else if (moved && !reduceMotion) {
            f.anim.slide = { fromX: prev.x, fromZ: prev.z, t: 0, dur: 0.8 };
            f.g.position.set(prev.x, 0.05, prev.z);
          }
        } else if (before.size > 0 && !reduceMotion) {
          // a new man in the XI runs on from the nearer touchline, level with his spot
          const fromX = sideOf(f.homeX) * TOUCHLINE;
          f.anim.slide = { fromX, fromZ: f.homeZ, t: 0, dur: Math.max(0.9, Math.abs(f.homeX - fromX) / RUN_SPEED), run: true };
          f.g.position.set(fromX, 0.05, f.homeZ);
        }
        scene.add(f.g);
      }
      const same = (id: number) => {
        const a = before.get(id);
        const f = figures.find((x) => x.def.id === id);
        return !!a && !!f && !f.anim.slide && f.anim.pop == null && Math.abs(a.homeX - f.homeX) < 0.05 && Math.abs(a.homeZ - f.homeZ) < 0.05;
      };
      const from = saved && figures.find((x) => x.def.id === saved.fromId);
      const to = saved && figures.find((x) => x.def.id === saved.toId);
      if (saved && from && to && same(saved.fromId) && same(saved.toId)) {
        pass = { from, to, phase: saved.phase, t: saved.t, legT: saved.legT, dur: saved.dur, last: saved.last, wait: saved.wait, rest: saved.rest };
        settling = settlingIds.flatMap((x) => {
          const f = figures.find((y) => y.def.id === x.id);
          return f && f !== from ? [{ f, t: x.t }] : [];
        });
      } else {
        pass = null;
        settling = [];
        stopPassing();
      }
      if (selected != null) {
        // the focused player may have moved, or may no longer be in the lineup
        const f = figures.find((x) => x.def.id === selected);
        const was = before.get(selected);
        if (!f) {
          selected = null;
          celebrating = null;
          goTo(BROADCAST);
          report();
        } else if (was && (Math.abs(was.homeX - f.homeX) > 0.05 || Math.abs(was.homeZ - f.homeZ) > 0.05)) {
          goTo(focusShot(f.homeX, f.homeZ, f.scale));
        }
      }
      // a rebuild may have dropped the player who was celebrating: never stay "celebrating" with nobody doing it
      const now = figures.find((x) => x.anim.current)?.anim.current?.kind ?? null;
      if (now !== celebrating) {
        celebrating = now;
        report();
      }
      draw();
    },
    setAmbient(on) {
      ambient = on && !reduceMotion;
      if (!ambient) stopPassing();
      draw();
    },
    knockOver() {
      if (reduceMotion || disposed) return false;
      const down = figures.filter(canFall);
      if (!down.length) return false;
      if (celebrating === null) stopPassing();
      for (const f of down) f.anim.fall = { t: -Math.random() * 0.35, yaw: (Math.random() - 0.5) * 2.4 };
      opts.onPoke?.("shake");
      draw();
      return true;
    },
    celebrate(id, kind) {
      if (reduceMotion || selected != null || disposed) return "refused";
      if (celebrating !== null) return "busy";
      const f = figures.find((x) => x.def.id === id);
      if (!f || f.anim.current || f.anim.slide || f.anim.pop != null) return "refused";
      stopPassing(); // the ball is put down; he takes the moment where he stands
      f.anim.fall = null; // a goal gets him straight back up
      f.anim.queue = [kind];
      startNext(f, 0);
      if (kind === "goal") {
        // the net ripples; the camera pushes part of the way in, and back after
        stadium.goal();
        goTo(goalPushShot(f.homeX, f.homeZ, f.scale));
        pushedIn = true;
        showMoment(id);
      }
      draw();
      return "played";
    },
    setSelected(id) {
      if (id === selected) return;
      // a quick double tap can start his keepy-uppies before the page has passed on the first tap: they carry on
      const keepsGoing = figures.find((f) => f.def.id === id && f.anim.current?.kind === "juggle");
      // a live celebration in progress ends at once: the tap takes over the stage
      for (const f of figures) {
        if (f === keepsGoing) continue;
        if (f.anim.current || f.anim.queue.length) {
          f.anim.queue = [];
          f.anim.current = null;
          restPose(f);
        }
      }
      const prev = figures.find((f) => f.def.id === selected);
      if (prev) {
        prev.anim.queue = [];
        prev.anim.current = null;
        restPose(prev);
      }
      selected = id;
      if (pushedIn) {
        pushedIn = false;
        showMoment(null);
      }
      if (!keepsGoing) stopPassing(); // everyone squares up now, before his celebration is queued
      for (const f of figures) f.ring.visible = f.def.id === id;
      celebrating = keepsGoing ? "juggle" : null;
      const f = figures.find((x) => x.def.id === id);
      if (!f) {
        goTo(BROADCAST);
      } else {
        if (f.anim.fall) {
          f.anim.fall = null;
          restPose(f);
        }
        goTo(focusShot(f.homeX, f.homeZ, f.scale));
        if (!reduceMotion && !keepsGoing) {
          f.anim.queue = momentsFor(f.def.goals, f.def.cleanSheet);
          startNext(f, GLIDE_SECONDS * 0.7);
        }
      }
      report();
      draw();
    },
    dispose() {
      disposed = true;
      showMoment(null); // a moment cut short (pitch scrolled away) must not leave every tag hidden
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("click", onClick);
      canvas.removeEventListener("webglcontextrestored", draw);
      document.removeEventListener("visibilitychange", onVisible);
      selected = null;
      celebrating = null;
      report();
      pass = null;
      clearFigures();
      for (const l of leaving) disposeFigure(l.f);
      leaving = [];
      staticOwned.forEach((o) => o.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
