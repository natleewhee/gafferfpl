"use client";

import { useEffect, useRef, useState } from "react";
import { usePrefersReducedMotion, useShownPitchView } from "@/lib/pitchView";
import { SHELF_SPACES, type Trophy, type TrophyKind } from "@/lib/trophies";
import BottomSheet from "./BottomSheet";
import type { CabinetHandle } from "./pitch3d/cabinet";

/** For a device showing the flat pitch, or one that can't start 3D. */
const FLAT: Record<TrophyKind, string> = { cup: "🏆", armband: "©️", bench: "🪑", medal: "🏅", flame: "🔥", shield: "🛡️", rocket: "🚀" };

/** The season's trophies in a 3D cabinet. Tapping one brings it off the shelf and tells its story. */
export default function TrophyRoom({ trophies, onClose }: { trophies: Trophy[]; onClose: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const cabinet = useRef<CabinetHandle | null>(null);
  const [picked, setPicked] = useState(0);
  const [failed, setFailed] = useState(false);
  const reduced = usePrefersReducedMotion();
  const in3d = useShownPitchView() === "3d" && !failed;
  const kinds = trophies.map((t) => t.kind).join(",");

  useEffect(() => {
    if (!in3d) return;
    let gone = false;
    void import("./pitch3d/cabinet")
      .then(({ createCabinet }) => {
        if (gone || !hostRef.current) return;
        cabinet.current = createCabinet(hostRef.current, kinds.split(",") as TrophyKind[], reduced);
      })
      .catch(() => {
        if (!gone) setFailed(true); // no WebGL here: the flat shelves below say the same
      });
    return () => {
      gone = true;
      cabinet.current?.dispose();
      cabinet.current = null;
    };
  }, [in3d, kinds, reduced]);

  const shown = trophies[picked];
  return (
    <BottomSheet label="Trophy room" onClose={onClose}>
      <h2 className="font-mono text-[15px] font-bold tracking-[0.12em] text-ink">TROPHY ROOM</h2>
      <div
        ref={hostRef}
        data-testid="trophy-cabinet"
        data-view={in3d ? "3d" : "flat"}
        className="relative mt-3 aspect-[52/66] w-full overflow-hidden rounded-xl border border-[#54371f] bg-[#2a1c12]"
      >
        <div className="absolute inset-0 grid grid-cols-2 grid-rows-3">
          {Array.from({ length: SHELF_SPACES }, (_, i) => {
            const t = trophies[i];
            if (!t) return <span key={i} className="flex items-end justify-center pb-[6%] text-xs text-white/60">Still to win</span>;
            return (
              <button
                key={t.kind}
                type="button"
                aria-pressed={picked === i}
                onClick={() => {
                  setPicked(i);
                  cabinet.current?.pick(i);
                }}
                className="flex min-w-0 flex-col items-center justify-end px-1 pb-[2%] text-center focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--accent)]"
              >
                {!in3d && <span aria-hidden className="mb-2 text-4xl">{FLAT[t.kind]}</span>}
                <span className={`max-w-full rounded px-2 py-0.5 leading-tight ${picked === i ? "bg-[#f3b94d] text-[#1a1305]" : "bg-[#1a120b]/85 text-white"}`}>
                  <span className="block truncate text-xs">{t.title}</span>
                  <span className="block truncate font-mono text-sm font-bold">{t.value}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {shown && (
        <p className="mt-3 min-h-10 text-sm leading-snug text-ink-soft" role="status" data-testid="trophy-story">
          <span className="font-semibold text-ink">{shown.when}</span> · {shown.story}
        </p>
      )}
    </BottomSheet>
  );
}
