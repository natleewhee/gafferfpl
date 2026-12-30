"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  buildTracker,
  withinMatchWindow,
  type LivePayload,
  type TrackerView,
} from "@/lib/liveBlend";
import { buildRankThreats, stillToPlayCount } from "@/lib/rankThreats";
import { clockTime } from "@/lib/time";
import { staleness } from "@/lib/staleness";
import { duePoll } from "@/lib/pollBackoff";
import { recordError } from "@/lib/errorLog";
import { LiveLoadError, codeFromResponse, loadErrorLogText, plainLiveError, responseDetail } from "@/lib/liveErrors";
import DuelMini from "./DuelMini";
import LivePitch from "./LivePitch";
import { NextUpLines } from "./LiveUpdates";
import RollingNumber from "./RollingNumber";
import { compactRank } from "@/lib/rankChart";
import VsFieldCard from "./VsFieldCard";
import { useVsFieldGroup } from "./useVsFieldGroup";
import { beforeWeek } from "@/lib/form";

/* The in-gameweek surface (KTD7): while matches are live it leads the page with
 * a projected final total, the par band and arrow, and a per-player breakdown,
 * repolling `/api/live` about once a minute. Outside a match window it renders
 * the last figures with no polling (AE6); before the first kickoff it hides so
 * the planning table and pitch lead. All blend maths live in `liveBlend.ts`. */

const POLL_MS = 60_000;

const BAND_CLASS: Record<TrackerView["band"], string> = {
  green: "chip chip-accent",
  amber: "chip chip-warn",
  red: "chip chip-danger",
};

type Polls = { cur: LivePayload | null; prev: LivePayload | null };

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}
const useOnline = () =>
  useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

/** Points so far from the side that counts: the XI after auto-subs, or all 15 on Bench Boost (before any hit). */
export function scoreSoFar(view: TrackerView): number {
  return view.rows.filter((r) => !r.isBench || r.subbedIn || view.benchBoost).reduce((sum, r) => sum + r.pointsSoFar, 0);
}

/** The live score the header shows: points net of any hit, and the estimated overall rank. */
export type LiveScore = { gameweek: number; points: number; rank: number | null };

export default function LiveTracker({
  teamId,
  onActive,
  onWeek,
  onScore,
  form = [],
}: {
  // Told the live score after each poll, so the header can carry it while you scroll (Nat, 19 Dec).
  onScore?: (score: LiveScore | null) => void;
  /** the manager's gameweek points from their history; the card keeps the last 7 before the live week */
  form?: { gameweek: number; points: number }[];
  // Told whenever matches go live or stop, so other cards can make way.
  onActive?: (active: boolean) => void;
  // Told the live gameweek's state after each poll, so the Team tab can open on the right half.
  onWeek?: (week: { gameweek: number; allFinished: boolean }) => void;
  // Set only while viewing a shared link that differs from the saved
  // cookie (AppShell's isViewingSharedLink) -- passed through explicitly
  // so this tab follows the URL's team, not whatever's saved, per the
  // experience-roadmap plan's Phase 2 "Done when" list.
  teamId?: string | null;
}) {
  // Keep the last two polls: `prev` feeds off-pitch inference (frozen minutes).
  const [polls, setPolls] = useState<Polls>({ cur: null, prev: null });
  const [now, setNow] = useState<number>(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [lastOk, setLastOk] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const online = useOnline();
  // Polls that failed in a row, and when the last one started: after a few failures the timer
  // below polls less often (pollBackoff.ts). A success or the page coming back resets it.
  const failures = useRef(0);
  const lastAttempt = useRef(0);

  const tick = useCallback(async () => {
    lastAttempt.current = Date.now();
    try {
      const qs = teamId ? `?teamId=${teamId}` : "";
      const res = await fetch(`/api/live${qs}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) throw new LiveLoadError(json?.updating ? "fpl_updating" : codeFromResponse(res.status, json) ?? "unknown", responseDetail(res.status, json));
      setPolls((p) => ({ cur: json as LivePayload, prev: p.cur }));
      failures.current = 0;
      setError(null);
      setLastOk(new Date().toISOString());
    } catch (err) {
      // Keep only a code on screen: raw messages and paths never reach it. The report gets the detail.
      failures.current += 1;
      recordError("live", loadErrorLogText(err));
      setError(err instanceof LiveLoadError ? err.code : "unknown");
    } finally {
      setLoading(false);
      setNow(Date.now());
    }
  }, [teamId]);

  useEffect(() => {
    // Deferred one tick so the first poll's setState lands after mount, not
    // synchronously inside the effect.
    const t = setTimeout(tick, 0);
    return () => clearTimeout(t);
  }, [tick]);

  const active =
    polls.cur != null &&
    (polls.cur.matchesLive || withinMatchWindow(polls.cur.fixtures, now));

  useEffect(() => {
    onActive?.(active);
  }, [active, onActive]);

  const cur = polls.cur;
  const week = cur && cur.fixtures.length > 0 ? { gameweek: cur.gameweek, allFinished: cur.fixtures.every((f) => f.finished) } : null;
  useEffect(() => {
    if (week) onWeek?.(week);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the week's state changes
  }, [week?.gameweek, week?.allFinished, onWeek]);

  useEffect(() => {
    if (!active) return; // stopped outside match windows (AE6, R8)
    const id = setInterval(() => {
      // Nobody is looking: skip the poll to save battery and data. The wake
      // handler below catches up the moment the tab is visible again.
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
      if (!duePoll(failures.current, Date.now() - lastAttempt.current)) return;
      void tick();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [active, tick]);

  // A light clock so "updated 3 min ago" keeps counting between polls.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Back online: don't wait for the next scheduled poll.
  useEffect(() => {
    const onOnline = () => {
      failures.current = 0;
      void tick();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [tick]);

  // The interval above has no heartbeat of its own: if a poll is missed while
  // the tab is backgrounded right as a match ends, the tracker can freeze on
  // stale "playing" data indefinitely. Force an immediate re-check whenever
  // the tab regains focus/visibility so it self-heals instead of waiting up
  // to a full POLL_MS for the next scheduled tick.
  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState === "visible") {
        failures.current = 0;
        setNow(Date.now());
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, [tick]);

  const view = useMemo(
    () => (polls.cur ? buildTracker(polls.cur, polls.prev) : null),
    [polls],
  );

  // the header carries the score only while matches are on and one has kicked off: a 0 before
  // kickoff says nothing, and once the week is done the header goes back to rank and season points
  // ...and only while polls are landing: offline or failing, the panel says how old it is, so a
  // pulsing header score would claim to be live when it isn't
  const shown = Boolean(polls.cur && view && active && !error && online && polls.cur.fixtures.some((f) => f.started));
  const points = shown && view ? Math.round(scoreSoFar(view) - view.hit) : null;
  const rank = shown && view ? (view.estimatedRank?.rank ?? null) : null;
  const gw = polls.cur?.gameweek ?? null;
  useEffect(() => {
    onScore?.(points != null && gw != null ? { gameweek: gw, points, rank } : null);
  }, [points, rank, gw, onScore]);
  // a tracker that goes away (team change, sign-out) must not leave its score in the header
  useEffect(() => () => onScore?.(null), [onScore]);

  if (loading) return <TrackerSkeleton />;
  // First load failed outright (no live payload at all) -- still show
  // whatever we have (last result, and the deadline once a payload lands).
  if (!polls.cur || !view) {
    return error ? <LoadFailed error={error} online={online} onRetry={() => void tick()} /> : null;
  }

  const anyStarted = polls.cur.fixtures.some((f) => f.started);
  // Before any match kicks off there is nothing to *track* and par is
  // meaningless (KD6), and once the gameweek is data_checked (bonus applied,
  // stats final) the tracker's job is done too (KTD7) -- but the tab used to
  // just go blank for that whole stretch (deadline day through kickoff, and
  // again once the gameweek wraps up). Show the idle recap/countdown instead
  // of nothing so the tab always has content, and hand the *planning* lead
  // back to the Squad/Scenarios tabs rather than a frozen live score.
  if (!active && (!anyStarted || polls.cur.dataChecked)) {
    return null;
  }

  return (
    <TrackerPanel
      view={view}
      payload={polls.cur}
      prev={polls.prev}
      active={active}
      error={error}
      lastOk={lastOk}
      now={now}
      online={online}
      teamId={teamId}
      form={form}
    />
  );
}

/** The very first load failed and there is nothing to show: say why, and let
 * the user retry rather than leaving a silent blank. */
function LoadFailed({ error, online, onRetry }: { error: string; online: boolean; onRetry: () => void }) {
  return (
    <div className="panel rise flex items-center justify-between gap-3 p-4" role="alert" data-testid="live-failed">
      <p className="text-xs text-[var(--warn)]">
        {!online
          ? "You're offline. Live data will load when you're back."
          : plainLiveError(error)}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex h-11 shrink-0 items-center rounded-full border border-line px-3 text-xs text-ink-soft hover:border-border-strong"
      >
        Retry
      </button>
    </div>
  );
}

function TrackerSkeleton() {
  return (
    <div className="panel rise space-y-3 p-4">
      <div className="h-3 w-24 animate-pulse rounded bg-white/10" />
      <div className="h-9 w-40 animate-pulse rounded bg-white/[0.08]" />
      <div className="space-y-1.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-7 animate-pulse rounded bg-white/[0.05]" />
        ))}
      </div>
    </div>
  );
}

function TrackerPanel({
  view,
  payload,
  prev,
  active,
  error,
  lastOk,
  now,
  online,
  teamId,
  form,
}: {
  view: TrackerView;
  payload: LivePayload;
  prev: LivePayload | null;
  active: boolean;
  error: string | null;
  lastOk: string | null;
  now: number;
  online: boolean;
  teamId?: string | null;
  form: { gameweek: number; points: number }[];
}) {
  const fresh = staleness({
    lastOkMs: lastOk ? Date.parse(lastOk) : null,
    nowMs: now,
    active,
    error,
    online,
  });
  const vs = useVsFieldGroup({ payload, teamId });
  // popular players you don't own are ranked by the group you compare with (plain ownership when none is loaded)
  const threatLines = buildRankThreats(payload, prev, view, vs.group);
  // When the Vs the field card is up it already lists the players you don't own (by the chosen group), so
  // the pitch and the count under the score say the rest; without the card, Still to play carries them.
  const vsCardShown = Boolean(payload.eoGroups?.top1k || payload.eoGroups?.overall) && vs.chosen != null;
  const { toPlay, side } = stillToPlayCount(view);
  const currentScore = scoreSoFar(view);

  // Safety score: score above this and you're in the clear (green) --
  // reframed from the raw par/gap numbers, which read as unexplained jargon
  // rather than a single actionable threshold.
  const safetyScore = view.par + view.buffer;
  const bandStatus: Record<TrackerView["band"], string> = {
    green: "In the clear",
    amber: "Borderline",
    red: "At risk",
  };

  return (
    <div className="panel rise space-y-4 p-4" data-testid="live-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="eyebrow">
          Live · GW{payload.gameweek}
          {active ? (
            <span className="ml-2 inline-flex items-center gap-1 text-[var(--accent)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] pulse" /> updating
            </span>
          ) : (
            <span className="ml-2 text-ink-faint">final</span>
          )}
        </span>
        <span className="text-xs text-ink-faint">
          {fresh.level === "ok" ? fresh.text : `updated ${clockTime(lastOk)}`}
        </span>
      </div>

      {fresh.level !== "ok" && (
        <p
          role="status"
          data-testid="live-stale"
          data-level={fresh.level}
          className="rounded-lg border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-2 text-xs font-medium text-[var(--warn)]"
        >
          {fresh.text}
        </p>
      )}

      {/* one scoreboard row, so the pitch starts higher (Nat, 19 Dec): the rank is written
          compact ("~92k"), with the full figure for screen readers and on hover */}
      <div className={`grid gap-x-3 gap-y-3 ${view.estimatedRank ? "grid-cols-3" : "grid-cols-2"}`} data-testid="live-scoreboard">
        <div>
          <div className="stat text-3xl leading-none">{(currentScore - view.hit).toFixed(0)}</div>
          <div className="eyebrow mt-1">score</div>
        </div>
        <div>
          <div className="stat stat-glow text-3xl leading-none">
            {(view.projectedTotal - view.hit).toFixed(1)}
          </div>
          <div className="eyebrow mt-1">projected</div>
        </div>
        {view.estimatedRank && (
          <div title={`Estimated overall rank ~${view.estimatedRank.rank.toLocaleString("en-GB")}`}>
            <div className="stat text-3xl leading-none text-ink" aria-hidden="true">
              <RollingNumber value={view.estimatedRank.rank} prefix="~" lowerIsBetter format={compactRank} />
            </div>
            <span className="sr-only">about {view.estimatedRank.rank.toLocaleString("en-GB")}</span>
            <div className="eyebrow mt-1">
              est. rank
              {payload.provisional && <span className="chip ml-1">provisional</span>}
            </div>
          </div>
        )}
      </div>
      {toPlay > 0 && vsCardShown && (
        <p className="-mt-1 text-xs text-ink-soft" data-testid="to-play-line">
          <span className="font-semibold text-ink">{toPlay}</span> of your {side} still to play
        </p>
      )}
      {view.hit > 0 && (
        // its own line: in a three-column row "score · 52 − 4 hit" wrapped to three lines at 360px
        <p className="-mt-1 text-xs text-ink-faint" data-testid="hit-note">
          Score and projection are after your −{view.hit} hit ({currentScore.toFixed(0)} before it).
        </p>
      )}

      <DuelMini refreshKey={lastOk} />

      {!payload.dataChecked && view.rows.some((r) => r.subbedIn || r.subbedOut) && (
        <p className="text-xs text-ink-faint" data-testid="autosub-note">
          Auto-subs shown here are provisional: FPL confirms them when the gameweek ends.
        </p>
      )}

      {/* the score and the pitch come first during a live week: the two things checked every few
          minutes (Nat, 19 Dec). The safety line, Vs the field and the schedule follow. */}
      <LivePitch
        rows={view.rows}
        gameweek={payload.gameweek}
        cover={view.benchCover}
        polledAt={lastOk ? Date.parse(lastOk) : 0}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className={BAND_CLASS[view.band]}>{bandStatus[view.band]}</span>
        <span className="text-xs text-ink-soft">
          score above <span className="font-mono font-semibold text-ink">{safetyScore.toFixed(0)}</span>{" "}
          and you&rsquo;re in the clear
        </span>
        {payload.provisional ? (
          <span className="chip">provisional</span>
        ) : (
          view.lowConfidence && <span className="chip">low confidence</span>
        )}
      </div>
      {payload.provisional && (
        <p className="text-xs text-[var(--warn)]" data-testid="provisional-note">
          Your forecast couldn&rsquo;t be built, so these are rough.
        </p>
      )}

      {/* the live answer people look for next: am I gaining or losing on the field */}
      <VsFieldCard payload={payload} prev={prev} view={view} now={now} vs={vs} form={beforeWeek(form, payload.gameweek)} />

      {!vsCardShown && <StillToPlayCard view={view} lines={threatLines} />}

      <details className="text-xs text-ink-faint">
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-ink-soft hover:text-ink">
          How {view.estimatedRank ? "are the safety score and rank" : "is the safety score"} worked out?
        </summary>
        <div className="mt-1.5 space-y-1.5">
          <p>
            It&rsquo;s built from the gameweek average ({payload.liveAverage.toFixed(1)}) plus
            your own hold-rank margin (+{payload.parMargin.toFixed(1)}, from how far above the
            average you&rsquo;ve typically needed to score to hold rank in past gameweeks) — that
            sum is &ldquo;par&rdquo; ({view.par.toFixed(1)}), the break-even line. The safety score
            adds a buffer on top ({view.buffer.toFixed(0)} pts, a cushion since the margin itself
            is an estimate): score above the safety score and you&rsquo;re safely in the clear;
            between par and the safety score is borderline; below par you&rsquo;re on track to
            lose rank.
          </p>
          {view.lowConfidence && (
            <p>
              {payload.marginProvisional
                ? "Shown as low confidence right now because your hold-rank margin is still provisional (too few completed gameweeks) — the wider buffer applies and the band won't show green yet."
                : "Shown as low confidence right now because no match has kicked off — the projection is still the pre-match expectation and par isn't meaningful yet."}
            </p>
          )}
          {view.estimatedRank && (
            <>
              <p>
                <span className="font-medium text-ink-soft">Estimated overall rank:</span> FPL
                doesn&rsquo;t publish the live population&rsquo;s score distribution, so this is
                a personal calibration instead: fitted from how far your projected total
                ({view.projectedTotal.toFixed(1)}) sits above or below the gameweek average
                ({payload.liveAverage.toFixed(1)}), against how your own overall rank has actually
                moved with that gap over your last {view.estimatedRank.sampleSize} finished
                gameweeks. Treat it as a rough steer, not a real-time population estimate.
              </p>
              {view.estimatedRank.lastKnownRank != null && (
                <p>Last known rank: {view.estimatedRank.lastKnownRank.toLocaleString()}.</p>
              )}
            </>
          )}
        </div>
      </details>

    </div>
  );
}

/** One card for what is left this gameweek: the count of your players still to
 * play, who plays when (SGT) and who is due bonus, then what could move your
 * rank (your armband, the model's expectation, popular players you don't
 * count). Hidden when there is nothing true to say. */
function StillToPlayCard({ view, lines }: { view: TrackerView; lines: ReturnType<typeof buildRankThreats> }) {
  const { toPlay, side } = stillToPlayCount(view);
  // the side that counts: the post-autosub XI, or all 15 on Bench Boost (same set as the count line)
  const counting = view.rows.filter((r) => r.inLineup);
  const hasNextUp = counting.some((r) => r.status === "playing" || r.status === "notStarted" || r.bonusPending);
  if (toPlay === 0 && !hasNextUp && lines.length === 0) return null;
  return (
    <section aria-labelledby="rank-threats-h" data-testid="rank-threats" className="space-y-2 rounded-xl border border-line p-3">
      <h3 id="rank-threats-h" className="eyebrow">
        {/* the long title only while the card still lists players you don't own (no Vs the field card) */}
        {lines.some((l) => l.kind === "missing") ? "Still to play: what could move your rank" : "Still to play"}
      </h3>
      <p className="text-xs font-medium text-ink" data-testid="still-to-play-count">
        {toPlay} of your {side}{" "}
        {toPlay === 1 ? "has" : "have"} a match left
      </p>
      {hasNextUp && <NextUpLines rows={counting} />}
      {lines.length > 0 && (
        <ul className="space-y-2 border-t border-line pt-2">
          {lines.map((l) => (
            <li key={l.key} data-kind={l.kind} className="flex gap-2 text-xs leading-snug text-ink-soft">
              <span
                aria-hidden
                className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${l.kind === "yours" ? "bg-[var(--accent)]" : "bg-[var(--warn)]"}`}
              />
              <span>
                <span className="sr-only">{l.kind === "yours" ? "Yours: " : "Not owned: "}</span>
                {l.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
