"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { myMultipliers } from "@/lib/importance";
import {
  BANNER_EVENTS,
  BANNER_MAX_GAP_MS,
  FEED_EVENTS,
  MAX_WATCHED,
  WATCH_MAX_EVENTS,
  WATCH_STORE_KEY,
  alertText,
  alertTone,
  alertsFor,
  effectText,
  feedEvents,
  leagueEffect,
  leagueStanding,
  matters,
  noMoveText,
  parseWatchStore,
  settledLive,
  type Alert,
  type LeagueEffect,
  type WatchStore,
} from "@/lib/leagueWatch";
import type { LivePayload, TrackerView } from "@/lib/liveBlend";
import { readJson, writeJson } from "@/lib/storage";
import { advanceStore, type SwingEvent } from "@/lib/swings";
import { clockTime } from "@/lib/time";
import { nameMap, signedPts } from "@/lib/vsField";
import { notify, setGoalAlerts, useGoalAlerts } from "./goalAlerts";
import { useWatchedLeagues } from "./useWatchedLeagues";

/* League feed: what every goal, assist and card in any live match does to you in the leagues you watch.
 * A new one comes up as a banner over whichever tab is open; the card keeps them all. */

const SHOWN = 6;
const BANNER_MS = 8_000;
/** A busy minute can bring several: the biggest go first, and any still waiting after this are left to the feed. */
const QUEUE_MS = 40_000;
const MAX_NOTIFICATIONS = 4;
const WIDE_GRID = "lg:grid lg:grid-cols-[var(--feed-columns)] lg:items-baseline lg:gap-x-4 lg:space-y-0";

export type WatchPlayer = { id: number; webName: string; team: string | null };
type Queued = SwingEvent & { seenAt: number };
type Line = { key: string; label: string; points: number; e: SwingEvent; name: string; club: string | null; effects: LeagueEffect[] };

const tone = (n: number) => (Math.abs(n) < 0.05 ? "text-ink-soft" : n > 0 ? "text-[var(--up)]" : "text-[var(--down)]");

export default function LeagueWatch({
  payload,
  view,
  players = [],
  teamId,
}: {
  payload: LivePayload;
  view: TrackerView;
  players?: WatchPlayer[];
  teamId?: string | null;
}) {
  const leagues = useWatchedLeagues({ gameweek: payload.gameweek, teamId });
  const { groups } = leagues;
  const mult = useMemo(() => myMultipliers(view, payload.picks.chip), [view, payload.picks.chip]);
  const [store, setStore] = useState<WatchStore | null>(() => parseWatchStore(readJson<unknown>(WATCH_STORE_KEY, null)));
  const [queue, setQueue] = useState<Queued[]>([]);
  const [fresh, setFresh] = useState<SwingEvent[]>([]); // the last poll's, for desktop notifications
  const alerts = useGoalAlerts();
  const [seen, setSeen] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [all, setAll] = useState(false);

  // A new poll: find what changed since the last one (state derived from props, as in ImpactFeed).
  if (seen !== payload.generatedAt) {
    setSeen(payload.generatedAt);
    const next = advanceStore(
      store,
      { gameweek: payload.gameweek, generatedAt: payload.generatedAt, live: settledLive(payload.liveByElement) },
      mult,
      null,
      { keep: FEED_EVENTS, max: WATCH_MAX_EVENTS },
    );
    setStore({ ...next, at: payload.generatedAt, settled: true });
    const pollAt = Date.parse(payload.generatedAt);
    if (leagues.ids.length && store && pollAt - Date.parse(store.at) <= BANNER_MAX_GAP_MS) {
      const known = new Set(store.events.map((e) => e.key)); // a reload can be handed the same poll again
      const found = next.events.filter((e) => !known.has(e.key) && BANNER_EVENTS.has(e.identifier));
      if (found.length) {
        setQueue((q) => [...q, ...found.map((e) => ({ ...e, seenAt: pollAt }))]);
        setFresh(found);
      }
    }
  }
  useEffect(() => {
    if (store) writeJson(WATCH_STORE_KEY, store);
  }, [store]);

  const who = useMemo(() => {
    const names = nameMap(payload);
    return new Map<number, { name: string; club: string | null }>([
      ...players.map((p): [number, { name: string; club: string | null }] => [p.id, { name: p.webName, club: p.team }]),
      ...Object.entries(names).map(([id, name]): [number, { name: string; club: string | null }] => [
        Number(id),
        { name, club: players.find((p) => p.id === Number(id) && p.webName === name)?.team ?? null },
      ]),
    ]);
  }, [payload, players]);

  const lineOf = (e: SwingEvent): Line | null => {
    const p = who.get(e.playerId);
    return p ? { key: e.key, label: e.label, points: e.points, e, ...p, effects: groups.map((g) => leagueEffect(e, g)) } : null;
  };
  // Every goal, assist and card in any match pops up; wait for all the leagues, so nobody's player is
  // called nobody's while one is still loading.
  const ready = groups.length > 0 && (groups.length === leagues.ids.length || leagues.error != null);
  const waiting = ready ? alertsFor(queue.map(lineOf).filter((l): l is Line => l != null)) : [];
  const banner = waiting[0] ?? null;
  const bannerKey = banner?.key ?? null;
  useEffect(() => {
    if (!bannerKey) return;
    const gone = new Set(bannerKey.split("+"));
    const t = setTimeout(() => setQueue((q) => q.filter((e) => !gone.has(e.key) && Date.now() - e.seenAt < QUEUE_MS)), BANNER_MS);
    return () => clearTimeout(t);
  }, [bannerKey]);

  // A desktop notification when the page isn't the one being looked at; in front of you the banner does.
  useEffect(() => {
    if (!fresh.length || !ready) return;
    const t = setTimeout(() => {
      setFresh([]);
      if (alerts !== "on" || (document.visibilityState === "visible" && document.hasFocus())) return;
      for (const a of alertsFor(fresh.map(lineOf).filter((l): l is Line => l != null)).slice(0, MAX_NOTIFICATIONS)) {
        const { title, body } = alertText(a);
        notify(title, body, a.key);
      }
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per poll's events, when the leagues are in
  }, [fresh, ready, alerts]);

  const lines = store && store.gw === payload.gameweek
    ? feedEvents(store.events)
        .reverse()
        .filter((e) => e.big || groups.some((g) => matters(leagueEffect(e, g))))
        .map(lineOf)
        .filter((l): l is Line => l != null)
    : [];
  const shown = all ? lines : lines.slice(0, SHOWN);

  // on a wide screen each league is a column, under its name and your score against it
  const columns = { "--feed-columns": `minmax(0,1.3fr) repeat(${groups.length}, minmax(0,1fr))` } as CSSProperties;

  const openPicker = () => {
    setPicking((p) => !p);
    if (!leagues.list) void leagues.loadList();
  };

  return (
    <section aria-labelledby="league-feed-h" data-testid="league-feed" className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id="league-feed-h" className="eyebrow">
          League feed
        </h3>
        <button
          type="button"
          aria-expanded={picking}
          onClick={openPicker}
          className="hit-44 relative inline-flex h-8 shrink-0 items-center text-xs font-medium text-ink-soft hover:text-ink"
        >
          {leagues.ids.length ? `Leagues (${leagues.ids.length})` : "Pick leagues"} <span aria-hidden className="ml-1">{picking ? "\u25B4" : "\u25BE"}</span>
        </button>
      </div>

      {picking && (
        <div role="group" aria-label={`Leagues to watch, up to ${MAX_WATCHED}`} data-testid="league-feed-picker" className="space-y-1">
          {!leagues.list && !leagues.error && (
            <p role="status" className="text-xs text-ink-faint">
              Finding your leagues&hellip;
            </p>
          )}
          {leagues.list?.length === 0 && <p className="text-xs text-ink-faint">You are not in a private classic league yet.</p>}
          {leagues.list?.map((l) => {
            const on = leagues.ids.includes(l.leagueId);
            return (
              <button
                key={l.leagueId}
                type="button"
                aria-pressed={on}
                disabled={!on && leagues.full}
                onClick={() => leagues.toggle(l.leagueId)}
                className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border px-3 text-left text-xs font-medium disabled:opacity-50 ${on ? "border-[var(--accent)] text-ink" : "border-line text-ink-soft"}`}
              >
                <span className="truncate">{l.leagueName}</span>
                {on && <span aria-hidden>&#10003;</span>}
              </button>
            );
          })}
          {leagues.full && <p className="text-xs text-ink-faint">{MAX_WATCHED} at most.</p>}
        </div>
      )}

      {leagues.error && (
        <div role="alert" className="flex items-center justify-between gap-3">
          <p className="text-xs text-[var(--warn)]">{leagues.error}</p>
          <button type="button" onClick={leagues.retry} className="inline-flex h-11 shrink-0 items-center rounded-full border border-line px-3 text-xs text-ink-soft hover:border-border-strong">
            Retry
          </button>
        </div>
      )}

      {leagues.ids.length === 0 ? (
        !picking && <p className="text-xs text-ink-faint">Pick up to {MAX_WATCHED} leagues to see what each goal does to you and your rivals.</p>
      ) : (
        <>
          {groups.length < leagues.ids.length && !leagues.error && (
            <p role="status" className="text-xs text-ink-faint">
              Reading your rivals&rsquo; teams&hellip;
            </p>
          )}
          {groups.length > 0 && (
            <div data-testid="league-feed-standing" className={`space-y-0.5 ${WIDE_GRID}`} style={columns}>
            <p className="text-xs text-ink-faint">You vs each league&rsquo;s average</p>
            <ul className="space-y-0.5 lg:contents">
              {groups.map((g, i) => {
                const s = leagueStanding(mult, view.hit, g, payload.liveByElement);
                return (
                  <li key={i} className="flex items-baseline justify-between gap-2 text-xs text-ink-soft lg:block">
                    <span className="truncate font-medium text-ink lg:block">{g.label}</span>
                    <span className="shrink-0">
                      <span className={`font-mono font-semibold ${tone(s.points)}`}>{signedPts(s.points)}</span> pts, {signedPts(s.toPlay)} to play
                    </span>
                  </li>
                );
              })}
            </ul>
            </div>
          )}
          {groups.length > 0 && lines.length === 0 && (
            <p className="text-xs text-ink-faint">Goals, assists and cards from every match will show here as they happen.</p>
          )}
          {groups.length > 0 && lines.length > 0 && (
            <ul className="divide-y divide-line border-t border-line">
              {shown.map((l) => (
                <li key={l.key} className={`py-1.5 ${WIDE_GRID}`} style={columns} data-testid="league-feed-row">
                  <p className="flex items-baseline gap-2 text-xs">
                    <span className="shrink-0 font-mono text-ink-faint">{clockTime(l.e.at)}</span>
                    <EventTitle line={l} />
                  </p>
                  {l.effects.some(matters) ? <Effects line={l} columns /> : <p className="text-xs text-ink-faint lg:col-[2/-1]">{noMoveText([l])}</p>}
                </li>
              ))}
            </ul>
          )}
          {groups.length > 0 && lines.length > SHOWN && (
            <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="hit-44 relative inline-flex h-8 items-center text-xs font-medium text-ink-soft hover:text-ink">
              {all ? "Show fewer" : `${lines.length - SHOWN} earlier`}
            </button>
          )}
        </>
      )}

      {leagues.ids.length > 0 && alerts !== "unsupported" && (
        <div className="flex items-center justify-between gap-3 border-t border-line pt-2">
          <p className="text-xs text-ink-faint">
            {alerts === "blocked"
              ? "Notifications are blocked for this site in your browser\u2019s settings."
              : alerts === "on"
                ? "Goals pop up on your desktop while this page is open in the background."
                : "Get goals as desktop notifications while you do something else."}
          </p>
          {alerts !== "blocked" && (
            <button
              type="button"
              aria-pressed={alerts === "on"}
              onClick={() => void setGoalAlerts(alerts !== "on")}
              className={`inline-flex h-11 shrink-0 items-center rounded-full border px-3 text-xs font-medium ${alerts === "on" ? "border-[var(--accent)] text-ink" : "border-line text-ink-soft hover:border-border-strong"}`}
            >
              Goal alerts{alerts === "on" ? " on" : ""}
            </button>
          )}
        </div>
      )}

      <Banner alert={banner} more={waiting.length - 1} onClose={() => setQueue([])} />
    </section>
  );
}

function EventTitle({ line: { e, name, club } }: { line: Line }) {
  return (
    <span className="min-w-0 flex-1 text-ink">
      <span className="font-semibold">{name}</span> {e.label}
      {club && <span className="text-ink-faint"> · {club}</span>}
      <span className="font-mono text-ink-soft"> {signedPts(e.points, 0)}</span>
    </span>
  );
}

/** One line per league it moves you in. `columns`: on a wide screen every league keeps its column instead. */
function Effects({ line, columns = false }: { line: Line; columns?: boolean }) {
  return (
    <ul className={columns ? "lg:contents" : undefined}>
      {line.effects.map((x, i) =>
        matters(x) ? (
          <li key={i} className="flex items-baseline gap-2 text-xs leading-snug text-ink-soft">
            <span className={`w-10 shrink-0 text-right font-mono font-semibold ${columns ? "lg:w-auto" : ""} ${tone(x.impact)}`}>{signedPts(x.impact)}</span>
            <span className="min-w-0">
              {line.effects.length > 1 && <span className={`text-ink ${columns ? "lg:sr-only" : ""}`}>{x.label}: </span>}
              {effectText(x)}
            </span>
          </li>
        ) : columns ? (
          <li key={i} aria-hidden className="hidden text-xs text-ink-faint lg:block">
            &ndash;
          </li>
        ) : null,
      )}
    </ul>
  );
}

const TONE_COLOR = { 1: "var(--up)", 0: "var(--border-strong)", [-1]: "var(--down)" } as const;

/** Over whichever tab is open: under the header and the tab bar, or on a wide screen in the bottom corner,
 * clear of the tabs. The live region stays mounted so a screen
 * reader hears each new one. */
function Banner({ alert, more, onClose }: { alert: Alert<Line> | null; more: number; onClose: () => void }) {
  const color = alert ? TONE_COLOR[alertTone(alert)] : undefined;
  return createPortal(
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--sticky-header,0px)+var(--sticky-tabs,0px)+8px)] z-40 flex justify-center px-3 lg:bottom-6 lg:top-auto lg:justify-end lg:px-6"
      style={{ viewTransitionName: "league-banner" }} // its own layer, so a tab change slides under it
    >
      {alert && (
        <div
          key={alert.key}
          data-testid="league-banner"
          data-tone={alertTone(alert)}
          className="banner-in pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-xl border p-3 shadow-2xl"
          style={{ borderColor: color, borderLeftWidth: 5, background: `color-mix(in srgb, ${color} ${alert.moves ? 14 : 0}%, var(--bg-2))` }}
        >
          <div className="min-w-0 flex-1 space-y-1">
            {alert.lines.map((l) => (
              <p key={l.key} className={`flex ${alert.moves ? "text-base" : "text-sm"}`}>
                <EventTitle line={l} />
              </p>
            ))}
            {alert.moves ? <Effects line={alert.lines[0]} /> : <p className="text-xs text-ink-soft">{noMoveText(alert.lines)}</p>}
            {more > 0 && <p className="text-xs text-ink-faint">{more} more coming</p>}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="-m-2 inline-flex h-11 w-11 shrink-0 items-center justify-center text-ink-soft hover:text-ink">
            <span aria-hidden>&#10005;</span>
          </button>
        </div>
      )}
    </div>,
    document.body,
  );
}
