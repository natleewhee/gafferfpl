/* A player's opponents this gameweek, as the pitch's opponent strip shows them (Nat, 16 Dec). */

export type OppLeg = {
  label: string;
  fdr: number | null | undefined;
  /** Shown after the label unless the 3D tag has shrunk to number-only: " H" there, so "BOU H" becomes "BOU". */
  tail?: string;
  /** In a double, a leg already played: drawn faded, and said as "played". */
  over?: boolean;
};

/** What a screen reader hears for the strip: "CHE (H)" at FDR 4 → "CHE home, difficulty 4"; a double joins with "and". */
export function spokenLegs(legs: OppLeg[]): string {
  if (!legs.length) return "no fixture";
  return legs
    .map((l) => {
      const m = /^(.+?) \((H|A)\)$/.exec(l.label);
      const where = m ? (m[2] === "H" ? "home" : "away") : "";
      return `${m ? m[1] : l.label}${where ? ` ${where}` : ""}${l.fdr != null ? `, difficulty ${l.fdr}` : ""}${l.over ? ", played" : ""}`;
    })
    .join(" and ");
}
