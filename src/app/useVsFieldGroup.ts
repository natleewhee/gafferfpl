"use client";

import { useMemo, useState } from "react";
import type { EoGroup, EoGroupId } from "@/lib/eoTypes";
import type { LivePayload } from "@/lib/liveBlend";
import { readItem, writeItem } from "@/lib/storage";
import { availableGroups, chooseGroup, GROUP_STORAGE_KEY } from "@/lib/vsField";
import { useLeagueEo } from "./useLeagueEo";

/* The comparison group chosen for "Vs the field" (Top 1k, Overall or a league), remembered in
 * localStorage. It is held once, by the Live panel, and handed to the card's switch and to the "still to
 * play" card, so the two always show the same group. */

export function useVsFieldGroup({ payload, teamId }: { payload: LivePayload; teamId?: string | null }) {
  const [saved, setSaved] = useState<string | null>(() => readItem(GROUP_STORAGE_KEY));
  const league = useLeagueEo({ gameweek: payload.gameweek, teamId, wanted: saved === "league" });
  const groups = useMemo(() => availableGroups(payload.eoGroups, league.group), [payload.eoGroups, league.group]);
  const chosen: EoGroupId | null = saved === "league" ? "league" : chooseGroup(saved, groups.map((g) => g.id));
  const group: EoGroup | null = groups.find((g) => g.id === chosen) ?? null;
  const remember = (id: EoGroupId) => {
    setSaved(id);
    writeItem(GROUP_STORAGE_KEY, id);
  };
  return { league, groups, chosen, group, remember };
}

export type VsFieldGroup = ReturnType<typeof useVsFieldGroup>;
