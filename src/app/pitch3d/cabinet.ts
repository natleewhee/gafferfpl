import * as THREE from "three";
import type { TrophyKind } from "@/lib/trophies";
import { SHELF_SPACES } from "@/lib/trophies";
import { clamp01, ease, easeOut } from "./moves";
import { ball, bake, capsule, lathe, P, type Part } from "./shapes";

/* The trophy cabinet: three lit shelves of two. The camera is set so each shelf space fills one cell of
 * a 2 x 3 grid exactly; the page lays its buttons and plates over the same grid. Draws only while
 * something moves, like the pitch. */

THREE.ColorManagement.enabled = false;
const LIGHT = Math.PI;
const CELL_W = 2.6;
const CELL_H = 2.2;
const SHELF = 0.72; // each shelf's front edge, where the page puts the plates
const GOLD = "#f0b840";
const DARK_GOLD = "#b97f1e";
const SILVER = "#cfd8e0";
const WOOD = "#8a5a33";

/** Each trophy, standing on y = 0 and about 1.3 tall. */
function parts(kind: TrophyKind): Part[] {
  const plinth = [P(new THREE.CylinderGeometry(0.36, 0.42, 0.16, 24), "#20262e", { y: 0.08 })];
  const torus = (r: number, tube: number) => new THREE.TorusGeometry(r, tube, 8, 24);
  switch (kind) {
    case "cup":
      return [
        ...plinth,
        P(lathe([[0.0001, 0.16], [0.26, 0.16], [0.2, 0.24], [0.07, 0.34], [0.07, 0.5], [0.24, 0.58], [0.4, 0.78], [0.45, 1.06], [0.47, 1.28], [0.41, 1.28], [0.36, 0.9], [0.0001, 0.72]]), GOLD),
        P(torus(0.19, 0.04), DARK_GOLD, { x: -0.52, y: 1.0, sy: 1.2 }),
        P(torus(0.19, 0.04), DARK_GOLD, { x: 0.52, y: 1.0, sy: 1.2 }),
      ];
    case "armband":
      return [
        ...plinth,
        P(new THREE.CylinderGeometry(0.06, 0.1, 0.3, 12), SILVER, { y: 0.3 }),
        // a big C, open to the right
        P(new THREE.TorusGeometry(0.38, 0.12, 10, 28, Math.PI * 1.5), GOLD, { y: 0.9, rz: Math.PI / 4 }),
        P(ball(0.12), GOLD, { x: 0.27, y: 1.17 }),
        P(ball(0.12), GOLD, { x: 0.27, y: 0.63 }),
      ];
    case "bench": {
      const plank = (y: number, z: number, rx = 0) => P(new THREE.BoxGeometry(1.35, 0.07, 0.17), WOOD, { y, z, rx });
      const leg = (x: number) => [
        P(new THREE.BoxGeometry(0.08, 0.42, 0.42), "#39424c", { x, y: 0.21 }),
        P(new THREE.BoxGeometry(0.08, 0.6, 0.07), "#39424c", { x, y: 0.66, z: -0.24, rx: -0.15 }),
      ];
      return [plank(0.46, 0.14), plank(0.46, -0.07), plank(0.68, -0.2, 1.42), plank(0.9, -0.23, 1.42), ...leg(-0.52), ...leg(0.52)];
    }
    case "medal":
      return [
        P(new THREE.BoxGeometry(0.17, 0.62, 0.04), "#d5483f", { x: -0.16, y: 1.06, rz: 0.3 }),
        P(new THREE.BoxGeometry(0.17, 0.62, 0.04), "#3b6fd1", { x: 0.16, y: 1.06, rz: -0.3 }),
        P(new THREE.CylinderGeometry(0.42, 0.42, 0.09, 32), DARK_GOLD, { y: 0.5, rx: Math.PI / 2 }),
        P(new THREE.CylinderGeometry(0.33, 0.33, 0.13, 32), GOLD, { y: 0.5, rx: Math.PI / 2 }),
        P(new THREE.BoxGeometry(0.08, 0.32, 0.17), "#fff3cf", { y: 0.5 }),
      ];
    case "flame":
      return [
        ...plinth,
        P(lathe([[0.0001, 0.16], [0.28, 0.24], [0.4, 0.46], [0.34, 0.72], [0.16, 1.02], [0.0001, 1.34]]), "#e8502c", { sz: 0.7 }),
        P(lathe([[0.0001, 0.16], [0.16, 0.22], [0.2, 0.38], [0.1, 0.66], [0.0001, 0.84]]), "#e8502c", { x: -0.28, y: 0.04, rz: 0.18 }),
        P(lathe([[0.0001, 0.16], [0.16, 0.22], [0.2, 0.38], [0.1, 0.62], [0.0001, 0.78]]), "#e8502c", { x: 0.28, y: 0.04, rz: -0.18 }),
        P(lathe([[0.0001, 0.18], [0.2, 0.26], [0.26, 0.42], [0.16, 0.68], [0.0001, 0.94]]), "#ffc93d", { z: 0.13, sz: 0.75 }),
      ];
    case "shield":
      return [
        ...plinth,
        P(new THREE.CylinderGeometry(0.55, 0.55, 0.1, 36), WOOD, { y: 0.74, rx: Math.PI / 2 }),
        P(new THREE.CylinderGeometry(0.42, 0.42, 0.15, 36), SILVER, { y: 0.74, rx: Math.PI / 2 }),
        ...Array.from({ length: 8 }, (_, i) => P(ball(0.045), GOLD, { x: Math.cos((i / 8) * Math.PI * 2) * 0.485, y: 0.74 + Math.sin((i / 8) * Math.PI * 2) * 0.485, z: 0.06 })),
        P(ball(0.17), GOLD, { y: 0.74, z: 0.08, sz: 0.5 }),
      ];
    case "rocket":
      return [
        ...plinth,
        P(capsule(0.05, 0.2), SILVER, { y: 0.24 }),
        P(lathe([[0.0001, 0.36], [0.17, 0.36], [0.24, 0.6], [0.22, 0.92], [0.12, 1.18], [0.0001, 1.36]]), "#eef3f7"),
        P(ball(0.1), "#3b6fd1", { y: 0.88, z: 0.19, sz: 0.5 }),
        ...[0, 1, 2].map((i) => P(new THREE.BoxGeometry(0.05, 0.3, 0.26), "#d5483f", { x: Math.sin((i * Math.PI * 2) / 3) * 0.26, z: Math.cos((i * Math.PI * 2) / 3) * 0.26, y: 0.46, ry: (i * Math.PI * 2) / 3 })),
      ];
  }
}

const ARRIVE = 0.5; // each trophy lands on its shelf, one after another
const ARRIVE_GAP = 0.13;
const SPIN = 1.5;

export type CabinetHandle = {
  /** Bring one trophy forward with a spin; null puts them all back. */
  pick(index: number | null): void;
  dispose(): void;
};

/** Throws if WebGL is unavailable, so the page can show the plain list instead. */
export function createCabinet(host: HTMLElement, kinds: TrophyKind[], reduceMotion: boolean): CabinetHandle {
  const canvas = document.createElement("canvas");
  canvas.className = "absolute inset-0 block h-full w-full";
  canvas.setAttribute("aria-hidden", "true");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  host.insertBefore(canvas, host.firstChild);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(o: T) => (owned.push(o), o);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#120d0a");
  scene.add(new THREE.HemisphereLight(0xfff1dc, 0x2a1c12, 0.75 * LIGHT));
  const key = new THREE.DirectionalLight(0xffffff, 0.6 * LIGHT);
  key.position.set(3, 6, 9);
  scene.add(key);

  // the front edge of the shelves is z = 0, and the frame is exactly two cells by three there
  const H = CELL_H * 3;
  const W = CELL_W * 2;
  const DEPTH = 1.9;
  const DISTANCE = 15;
  const camera = new THREE.PerspectiveCamera((2 * Math.atan(H / 2 / DISTANCE) * 180) / Math.PI, W / H, 1, 40);
  camera.position.set(0, 0, DISTANCE);

  const shelfY = (row: number) => H / 2 - (row + 1) * CELL_H + SHELF; // room below each for its plate
  const box = (w: number, h: number, d: number, c: string, x: number, y: number, z: number) => P(new THREE.BoxGeometry(w, h, d), c, { x, y, z });
  const wood: Part[] = [box(W, H, 0.1, "#3a2617", 0, 0, -DEPTH)];
  for (const s of [-1, 1]) wood.push(box(0.14, H, DEPTH, "#54371f", s * (W / 2 - 0.07), 0, -DEPTH / 2));
  for (let r = 0; r < 3; r++) wood.push(box(W, SHELF, DEPTH, "#5f3f24", 0, shelfY(r) - SHELF / 2, -DEPTH / 2));
  const mat = own(new THREE.MeshLambertMaterial({ vertexColors: true }));
  scene.add(new THREE.Mesh(own(bake(wood)), mat));

  // a warm pool of light on the back wall behind every space
  const glowCanvas = document.createElement("canvas");
  glowCanvas.width = glowCanvas.height = 64;
  const g2 = glowCanvas.getContext("2d")!;
  const grad = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,206,130,0.6)");
  grad.addColorStop(1, "rgba(255,206,130,0)");
  g2.fillStyle = grad;
  g2.fillRect(0, 0, 64, 64);
  const glowMat = own(new THREE.MeshBasicMaterial({ map: own(new THREE.CanvasTexture(glowCanvas)), transparent: true, depthWrite: false }));
  const glowGeo = own(new THREE.PlaneGeometry(2.4, 2));

  const shine = own(new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: 0x1c1c1c }));
  const items = Array.from({ length: SHELF_SPACES }, (_, i) => {
    const x = ((i % 2) - 0.5) * CELL_W;
    const y = shelfY(Math.floor(i / 2));
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(x * 0.94, y + 0.8, -DEPTH + 0.08);
    scene.add(glow);
    if (!kinds[i]) return null;
    const mesh = new THREE.Mesh(own(bake(parts(kinds[i]))), shine);
    mesh.position.set(x, y, -DEPTH / 2);
    scene.add(mesh);
    return { mesh, x, y, forward: 0, spin: SPIN };
  });

  let picked: number | null = null;
  let t = reduceMotion ? 99 : 0;
  let raf = 0;
  let last = 0;
  let disposed = false;
  function frame(ts: number) {
    raf = 0;
    if (disposed) return;
    const dt = last ? Math.min(0.05, (ts - last) / 1000) : 1 / 60;
    last = ts;
    t += dt;
    let active = false;
    items.forEach((it, i) => {
      if (!it) return;
      const a = clamp01((t - i * ARRIVE_GAP) / ARRIVE);
      if (a < 1) active = true;
      const want = picked === i ? 1 : 0;
      if (it.forward !== want) {
        const step = reduceMotion ? 1 : dt / 0.35;
        it.forward = want > it.forward ? Math.min(1, it.forward + step) : Math.max(0, it.forward - step);
        active = true;
      }
      if (it.spin < SPIN) {
        it.spin += dt;
        active = true;
      }
      const f = ease(it.forward);
      it.mesh.visible = a > 0;
      it.mesh.position.set(it.x * (1 - 0.04 * f), it.y + (1 - easeOut(a)) * 0.6 + 0.06 * f, -DEPTH / 2 + 0.75 * f);
      it.mesh.scale.setScalar(1 + 0.12 * f);
      it.mesh.rotation.y = -0.22 * Math.sign(it.x) + easeOut(it.spin / SPIN) * Math.PI * 2;
    });
    renderer.render(scene, camera);
    if (active && !document.hidden) draw();
    else last = 0;
  }
  function draw() {
    if (!raf && !disposed) raf = requestAnimationFrame(frame);
  }
  function resize() {
    if (!host.clientWidth || !host.clientHeight) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    draw();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();
  document.addEventListener("visibilitychange", draw);
  canvas.addEventListener("webglcontextrestored", draw);

  return {
    pick(index) {
      picked = index;
      const it = index == null ? null : items[index];
      if (it && !reduceMotion) it.spin = 0;
      draw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", draw);
      canvas.removeEventListener("webglcontextrestored", draw);
      owned.forEach((o) => o.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
