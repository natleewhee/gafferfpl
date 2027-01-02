import { fdrColor } from "@/lib/teamColors";

/* A player's opponent this gameweek, readable without tapping (Nat, 16 Dec, option A): one
 * FDR-coloured block per fixture, "BOU (H)", under the name tag. A double gameweek stacks two;
 * a blank shows "blank". Used on the model's pitch, the live pitch, the 3D tags, the Scenarios pitch
 * and the player sheet, so every pitch reads the same. */

import { spokenLegs, type OppLeg } from "@/lib/oppLegs";
export { spokenLegs, type OppLeg };

export default function OppStrip({ legs, size = "md" }: { legs: OppLeg[]; size?: "md" | "sm" }) {
  const text = size === "sm" ? "text-[10px]" : "text-[12px]";
  if (!legs.length) {
    return (
      <span
        className={`mt-0.5 block w-full rounded-[3px] bg-white/10 px-1 text-center font-mono ${text} leading-tight text-ink-faint`}
        data-testid="opp-strip"
        data-legs="0"
      >
        blank
      </span>
    );
  }
  return (
    <span className="mt-0.5 flex w-full flex-col gap-px" data-testid="opp-strip" data-legs={legs.length}>
      {legs.map((l, i) => (
        <span
          key={i}
          className={`block whitespace-nowrap rounded-[3px] ${size === "sm" ? "px-[3px]" : "px-1"} text-center font-mono ${text} font-semibold leading-tight ${l.over ? "line-through opacity-75" : ""}`}
          // dark text on every FDR colour: all five are light enough to read it at 4.5:1 or better
          // no rating: an uncoloured block, never FDR 3's grey
          style={l.fdr != null ? { background: fdrColor(l.fdr), color: "#0b1220" } : { background: "rgba(255,255,255,0.1)", color: "var(--ink)" }}
          title={l.fdr != null ? `FPL difficulty ${l.fdr} of 5` : "FPL difficulty not known"}
          data-fdr={l.fdr ?? ""}
          data-over={l.over ? "true" : undefined}
        >
          {l.label}
          {l.tail && <span className="group-data-[tag-size=xs]:hidden">{l.tail}</span>}
        </span>
      ))}
    </span>
  );
}
