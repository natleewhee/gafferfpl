/* A player's chance of an attacking return this gameweek, from the model's own components: the goals
 * and assists parts are expected points, so dividing by the points a goal (by position, engine/config.py
 * GOAL_POINTS) or an assist (3) is worth gives expected goals and assists, already scaled by his chance
 * of playing. Goals and assists in a match are close to Poisson, so with λ = xG + xA:
 *   P(at least one) = 1 − e^−λ,  P(two or more) = 1 − e^−λ(1 + λ). */

const GOAL_POINTS: Record<number, number> = { 1: 6, 2: 6, 3: 5, 4: 4 };
const ASSIST_POINTS = 3;

export type ReturnChance = { xg: number; xa: number; atLeastOne: number; twoPlus: number };

export function returnChance(
  elementType: number | null | undefined,
  components: { goals?: number; assists?: number } | null | undefined,
): ReturnChance | null {
  if (!components || elementType == null || !GOAL_POINTS[elementType]) return null;
  const xg = Math.max(0, components.goals ?? 0) / GOAL_POINTS[elementType];
  const xa = Math.max(0, components.assists ?? 0) / ASSIST_POINTS;
  const lambda = xg + xa;
  return { xg, xa, atLeastOne: 1 - Math.exp(-lambda), twoPlus: 1 - Math.exp(-lambda) * (1 + lambda) };
}
