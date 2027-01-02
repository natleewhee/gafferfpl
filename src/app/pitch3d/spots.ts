/* Where figures stand. Free of three.js so the lineup can be laid out without loading it. */

/** x/z for each row of the starting XI: keeper at the back, forwards up front. The rows are evenly spaced
 * as the broadcast camera sees them (so closer together near it), which leaves each row's tags their own
 * strip of grass instead of the row behind. */
export function formationSpots(rows: number[]): { x: number; z: number }[][] {
  const zs = rows.length === 4 ? [-14, -5.2, 2, 7.6] : rows.map((_, i) => -14 + (i * 21.6) / Math.max(rows.length - 1, 1));
  return rows.map((n, r) => {
    const spacing = n <= 1 ? 0 : Math.min(5.6, 19.2 / (n - 1));
    return Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * spacing, z: zs[r] }));
  });
}

/** Where a sent-off player stands: just off the grass on his own side, level with his spot. */
export const SENT_OFF_X = 11.7;
/** ...and no nearer the camera than this, so the broadcast frame keeps him in view. */
export const SENT_OFF_Z = -8;
