import * as THREE from "three";

/* Small building blocks for the 3D scenes: rounded shapes merged into one mesh with baked colours. */

export type Part = { geo: THREE.BufferGeometry; color: string; m: THREE.Matrix4 };
export type PartOpts = { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number };

export function P(geo: THREE.BufferGeometry, color: string, o: PartOpts = {}): Part {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(o.x ?? 0, o.y ?? 0, o.z ?? 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0)),
    new THREE.Vector3(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1),
  );
  return { geo, color, m };
}

/** Merge shapes into one geometry, baking each shape's colour into its vertices. */
export function bake(parts: Part[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  let off = 0;
  for (const p of parts) {
    const g = p.geo.clone();
    g.applyMatrix4(p.m);
    const c = new THREE.Color(p.color);
    const pa = g.attributes.position;
    const na = g.attributes.normal;
    for (let i = 0; i < pa.count; i++) {
      pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      nor.push(na.getX(i), na.getY(i), na.getZ(i));
      col.push(c.r, c.g, c.b);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off);
    else for (let i = 0; i < pa.count; i++) idx.push(i + off);
    off += pa.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  out.setIndex(idx);
  return out;
}

export const lathe = (points: [number, number][], seg = 24) =>
  new THREE.LatheGeometry(points.map((p) => new THREE.Vector2(p[0], p[1])), seg);

/** A capsule (cylinder with round ends), standing along y and centred on the origin. */
export function capsule(r: number, len: number, seg = 10) {
  const pts: [number, number][] = [];
  const h = len / 2;
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (i / n) * (Math.PI / 2);
    pts.push([Math.max(r * Math.cos(a), 0.0001), -h + r * Math.sin(a)]);
  }
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * (Math.PI / 2);
    pts.push([Math.max(r * Math.cos(a), 0.0001), h + r * Math.sin(a)]);
  }
  return lathe(pts, seg);
}

// fewer faces for small details (eyes, ears, hands, curls) than for the head
export const ball = (r: number) => (r < 0.2 ? new THREE.SphereGeometry(r, 8, 6) : new THREE.SphereGeometry(r, 14, 10));
