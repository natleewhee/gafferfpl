"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EoGroup, LeagueEoResponse } from "@/lib/eoTypes";
import { LEAGUE_LIST_KEY, WATCHED_LEAGUES_KEY, readLeagueEo, writeLeagueEo } from "@/lib/leagueEoCache";
import { MAX_WATCHED, parseWatched, toggleWatched } from "@/lib/leagueWatch";
import { readJson, writeJson } from "@/lib/storage";
import type { LeagueSummary, LeaguesResponse } from "./api/league/route";

/* The leagues the live feed watches: the choice (kept in this browser), the list to choose from, and
 * each league's picks, read once per gameweek and shared with Vs the field through leagueEoCache.ts.
 * Nothing is fetched until a league is picked. On a shared link (teamId set) the choice is not saved:
 * the saved leagues are your own team's. */

const LOAD_ERROR = "Couldn\u2019t read your leagues.";

export function useWatchedLeagues({ gameweek, teamId }: { gameweek: number; teamId?: string | null }) {
  const shared = Boolean(teamId);
  const [ids, setIds] = useState<number[]>(() => (shared ? [] : parseWatched(readJson<unknown>(WATCHED_LEAGUES_KEY, []))));
  const [list, setList] = useState<LeagueSummary[] | null>(() => (shared ? null : readJson<LeagueSummary[] | null>(LEAGUE_LIST_KEY, null)));
  const [groups, setGroups] = useState<Record<number, EoGroup>>({});
  const [failed, setFailed] = useState<number[]>([]);
  const [listError, setListError] = useState(false);
  const loading = useRef(new Set<string>());

  const query = useCallback(
    (extra: Record<string, string>) => `?${new URLSearchParams(teamId ? { ...extra, teamId } : extra)}`,
    [teamId],
  );

  const load = useCallback(
    async (id: number) => {
      const key = `${gameweek}:${id}`;
      if (loading.current.has(key)) return;
      loading.current.add(key);
      setFailed((f) => f.filter((x) => x !== id));
      try {
        let group = readLeagueEo(gameweek, id);
        if (!group) {
          const res = await fetch(`/api/league/eo${query({ leagueId: String(id) })}`, { cache: "no-store" });
          const json = (await res.json()) as LeagueEoResponse;
          // no managers read at all is a failure, not a league where nobody owns anyone
          if (!res.ok || "error" in json || !json.group?.managers?.length) throw new Error("league picks");
          group = json.group;
          writeLeagueEo(gameweek, id, group);
        }
        setGroups((g) => ({ ...g, [id]: group }));
      } catch {
        setFailed((f) => [...f.filter((x) => x !== id), id]);
      } finally {
        loading.current.delete(key);
      }
    },
    [gameweek, query],
  );

  useEffect(() => {
    const t = setTimeout(() => ids.forEach((id) => void load(id)), 0);
    return () => clearTimeout(t);
  }, [ids, load]);

  const loadList = useCallback(async () => {
    setListError(false);
    try {
      const res = await fetch(`/api/league${query({ list: "1" })}`, { cache: "no-store" });
      const json = (await res.json()) as Partial<LeaguesResponse>;
      if (!res.ok || !json.leagues) throw new Error("league list");
      setList(json.leagues);
      if (!shared) writeJson(LEAGUE_LIST_KEY, json.leagues);
    } catch {
      setListError(true);
    }
  }, [query, shared]);

  const toggle = (id: number) => {
    const next = toggleWatched(ids, id);
    setIds(next);
    if (!shared) writeJson(WATCHED_LEAGUES_KEY, next);
  };

  return {
    ids,
    list,
    /** the watched leagues whose picks are in, in the order they were picked */
    groups: ids.map((id) => groups[id]).filter((g): g is EoGroup => g != null && g.gameweek === gameweek),
    full: ids.length >= MAX_WATCHED,
    error: failed.some((id) => ids.includes(id)) || listError ? LOAD_ERROR : null,
    toggle,
    loadList,
    retry: () => {
      if (listError) void loadList();
      failed.forEach((id) => void load(id));
    },
  };
}
