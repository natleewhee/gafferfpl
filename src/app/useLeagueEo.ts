"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EoGroup, LeagueEoResponse } from "@/lib/eoTypes";
import { LEAGUE_ID_KEY, LEAGUE_LIST_KEY, readLeagueEo, writeLeagueEo } from "@/lib/leagueEoCache";
import { codeFromResponse, plainLiveError } from "@/lib/liveErrors";
import { leaguesReplyCopy } from "@/lib/leaguesError";
import { readItem, readJson, writeItem, writeJson } from "@/lib/storage";
import type { LeagueSummary, LeaguesResponse } from "./api/league/route";

/* The League option of "Vs the field": which of the manager's classic leagues to compare with, and that
 * league's EO. The league list comes from /api/league?list=1 (light: no standings) and is remembered; the
 * choice uses the Leagues tab's storage key. The EO comes from /api/league/eo, once per league per
 * gameweek (leagueEoCache.ts). Nothing is fetched until the League option is wanted. */

export type LeaguePhase = "idle" | "listing" | "loading" | "error";

const savedLeagueId = (): number | null => {
  const raw = readItem(LEAGUE_ID_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function useLeagueEo({ gameweek, teamId, wanted }: { gameweek: number; teamId?: string | null; wanted: boolean }) {
  const [leagueId, setLeagueId] = useState<number | null>(savedLeagueId);
  const [loaded, setLoaded] = useState<{ leagueId: number; gameweek: number; group: EoGroup } | null>(null);
  const [leagues, setLeagues] = useState<LeagueSummary[] | null>(() => readJson<LeagueSummary[] | null>(LEAGUE_LIST_KEY, null));
  const [picking, setPicking] = useState(false);
  const [phase, setPhase] = useState<LeaguePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0); // only the newest request may land

  const query = useCallback(
    (extra: Record<string, string>) => {
      const p = new URLSearchParams(extra);
      if (teamId) p.set("teamId", teamId);
      return p.toString() ? `?${p}` : "";
    },
    [teamId],
  );

  const loadGroup = useCallback(
    async (id: number) => {
      const req = ++latest.current;
      const cached = readLeagueEo(gameweek, id);
      if (cached) {
        setLoaded({ leagueId: id, gameweek, group: cached });
        setPhase("idle");
        setError(null);
        return;
      }
      setPhase("loading");
      setError(null);
      try {
        const res = await fetch(`/api/league/eo${query({ leagueId: String(id) })}`, { cache: "no-store" });
        const json = (await res.json().catch(() => null)) as LeagueEoResponse | null;
        if (req !== latest.current) return;
        if (!res.ok || !json || "error" in json || json.group?.id !== "league" || !json.group.eo) {
          setError(plainLiveError(codeFromResponse(res.status, json)));
          setPhase("error");
          return;
        }
        writeLeagueEo(gameweek, id, json.group);
        setLoaded({ leagueId: id, gameweek, group: json.group });
        setPhase("idle");
      } catch {
        if (req !== latest.current) return;
        setError("The connection dropped. Check your signal and try again.");
        setPhase("error");
      }
    },
    [gameweek, query],
  );

  // Load (or read from the cache) once the league option is wanted, and again for a new gameweek or league.
  useEffect(() => {
    if (!wanted || leagueId == null) return;
    const t = setTimeout(() => void loadGroup(leagueId), 0);
    return () => clearTimeout(t);
  }, [wanted, leagueId, loadGroup]);

  const fetchList = useCallback(async () => {
    setPhase("listing");
    setError(null);
    try {
      // the light list-only branch: names and ids, no standings or forecast build
      const res = await fetch(`/api/league${query({ list: "1" })}`, { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as Partial<LeaguesResponse> & { error?: string; updating?: boolean };
      if (!res.ok) {
        setError(leaguesReplyCopy(res.status, json));
        setPhase("error");
        return;
      }
      const list = json.leagues ?? [];
      setLeagues(list);
      writeJson(LEAGUE_LIST_KEY, list);
      setPhase("idle");
      if (list.length === 1) choose(list[0].leagueId); // nothing to pick from
    } catch {
      setError("The connection dropped. Check your signal and try again.");
      setPhase("error");
    }
  }, [query]);

  function choose(id: number) {
    setLeagueId(id);
    setPicking(false);
    writeItem(LEAGUE_ID_KEY, String(id));
  }

  /** Opens the league list (fetching it the first time). */
  const openPicker = useCallback(() => {
    setPicking(true);
    if (!leagues) void fetchList();
  }, [leagues, fetchList]);

  const retry = useCallback(() => {
    if (leagueId != null && !picking) void loadGroup(leagueId);
    else void fetchList();
  }, [leagueId, picking, loadGroup, fetchList]);

  const group = loaded && loaded.leagueId === leagueId && loaded.gameweek === gameweek ? loaded.group : null;
  return { leagueId, leagues, picking, phase, error, group, choose, openPicker, closePicker: () => setPicking(false), retry };
}
