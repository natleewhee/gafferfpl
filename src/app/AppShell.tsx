"use client";

import SectionBar, { type Section } from "./SectionBar";
import { LEAGUE_ID_KEY, LEAGUE_LIST_KEY, WATCHED_LEAGUES_KEY } from "@/lib/leagueEoCache";
import { removeItem } from "@/lib/storage";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type {
  BootstrapSnapshot,
  Forecast,
  OverridesFile,
} from "@/lib/snapshots";
import {
  OWNER_TEAM_ID,
  getClientTeamId,
  setClientTeamId,
  getUrlTeamId,
  setUrlTeamId,
} from "@/lib/teamId";
import { Header, Panel, Shell } from "./PageChrome";
import Pitch from "./Pitch";
import { PitchDataProvider } from "./pitch3d/Pitch3D";
import type { PitchKits, PitchLooks } from "@/lib/appearance";
import { usableLiveSquad, type LiveSquadFeed } from "@/lib/squadSync";
import BottomSheet from "./BottomSheet";
import DeadlineBanner from "./DeadlineBanner";
import TransferStatus from "./TransferStatus";
import SinceLastVisit from "./SinceLastVisit";
import History from "./History";
import LiveTracker, { type LiveScore } from "./LiveTracker";
import NextDigest from "./NextDigest";
import ModelRecordCard from "./ModelRecordCard";
import type { ModelRecord } from "@/lib/modelRecord";
import type { ArmbandVsModel } from "@/lib/armbandVsModel";
import type { TransferPayback } from "@/lib/transferPayback";
import NextVsField from "./NextVsField";
import type { FieldNext } from "@/lib/fieldEdge";
import LeaguesPage from "./LeaguesPage";
import RebuildButton from "./RebuildButton";
import RecapCard from "./RecapCard";
import Scenarios from "./Scenarios";
import TransferForm from "./TransferForm";
import AppTabs from "./AppTabs";
import TeamTab from "./TeamTab";
import AboutSheet from "./AboutSheet";
import { problemReport } from "@/lib/problemReport";
import { latestFrameStats } from "@/lib/frameBudget";
import {
  CLIENT_TIMEOUT_MS,
  INVALID_TEAM_ID_MESSAGE,
  NETWORK_MESSAGE,
  SLOW_LOAD_AFTER_MS,
  SLOW_LOAD_NOTE,
  TIMEOUT_MESSAGE,
  cleanTeamIdInput,
  forecastErrorMessage,
  isValidTeamIdInput,
  rejectedInputHint,
} from "@/lib/forecastErrors";
import { inviteShareData } from "@/lib/invite";
import { recordError } from "@/lib/errorLog";
import { clearCachedForecast, readCachedForecast, saveCachedForecast, savedForecastNote } from "@/lib/guestForecastCache";
import { rebuildDue } from "@/lib/rebuildDue";
import { STALE_AFTER_HOURS, describeAge, forecastAgeHours, sgDateTime } from "@/lib/time";
import CaptainShortlist from "./CaptainShortlist";
import FixtureTicker from "./FixtureTicker";
import SeasonStats from "./SeasonStats";
import { allowShake, askShake } from "@/lib/shake";
import { goToTab } from "@/lib/duelClient";
import TeamFixtures from "./TeamFixtures";
import { phoneStore, readPhoneTransfers, serverStore } from "@/lib/transferStore";
import { liveTransfers, type PendingTransfer } from "@/lib/transfers";
import type { TransferTools } from "./ReplaceSheet";
import { readShownPitchView, setPitchAmbient, setPitchView, usePitch3dFallback, usePitch3dUnavailable, usePitchAmbient, useShownPitchView, usePrefersReducedMotion } from "@/lib/pitchView";
import HeaderTicker from "./HeaderTicker";

const MENU_ITEMS = "[role=menuitem],[role=menuitemcheckbox]";

/** Thrown for a message that is already fit to show a person. */
class ForecastRequestError extends Error {}

/** Builds the problem report from what's on screen and puts it on the clipboard. Nothing is sent. */
async function copyProblemReport(ctx: { teamId: string | null; build?: string | null; forecast: Forecast | null }): Promise<boolean> {
  const tab = document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? "";
  const half = tab === "Team" ? document.querySelector<HTMLElement>("[data-team-half]:not([hidden])")?.dataset.teamHalf : undefined;
  const view = ctx.teamId ? [tab || "unknown tab", half].filter(Boolean).join(" · ") : "Team ID screen";
  const text = problemReport({
    teamId: ctx.teamId ?? "",
    view,
    targetGameweek: ctx.forecast?.targetGameweek,
    basedOnGameweek: ctx.forecast?.basedOnGameweek,
    forecastBuiltAt: ctx.forecast?.generatedAt,
    build: ctx.build,
    url: window.location.href,
    userAgent: navigator.userAgent,
    viewport: { width: window.innerWidth, height: window.innerHeight, dpr: Math.round(window.devicePixelRatio * 10) / 10 },
    pitch: readShownPitchView(),
    frames: latestFrameStats(),
    now: new Date(),
  });
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The header's overflow button: the team links, Report a problem and About live in this one
 * 44px menu instead of two pills, so they stay one tap away on every tab
 * without costing a row of screen. A real button (aria-haspopup, aria-expanded);
 * Arrow keys move, Escape closes and returns focus to the button. */
/** Bring a pitch into view (the one on this tab, else the Squad one) and knock everyone on it over. */
function shakePlayers() {
  const pitch = [...document.querySelectorAll<HTMLElement>("[data-testid=pitch3d]")].find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left > -r.width / 2 && r.left < window.innerWidth / 2;
  });
  if (!pitch) goToTab("squad");
  else if (pitch.getBoundingClientRect().top < 0 || pitch.getBoundingClientRect().top > window.innerHeight * 0.4) {
    window.scrollTo({ top: pitch.getBoundingClientRect().top + window.scrollY - 72, behavior: "smooth" });
  }
  setTimeout(askShake, pitch ? 500 : 900);
}

function TeamMenu({
  teamId,
  teamName,
  onChangeTeam,
  onAbout,
  onModel,
  onReport,
}: {
  teamId: string;
  teamName?: string;
  onChangeTeam: () => void;
  onAbout: () => void;
  /** opens the model's track record (and, for the app's own team, Rebuild) */
  onModel?: () => void;
  /** Copies the problem report; resolves true when it reached the clipboard. */
  onReport: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState<"" | "Link copied" | "Invite copied" | "Details copied" | "Couldn't copy">("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Web Share API on mobile (a share sheet beats a bare clipboard copy
  // there); clipboard everywhere else, including a share-sheet cancel.
  const share = async (data: ShareData & { url: string }, done: "Link copied" | "Invite copied") => {
    if (navigator.share) {
      try {
        await navigator.share(data);
        return;
      } catch {
        // user cancelled the share sheet, or the browser doesn't actually
        // support it despite the feature check -- fall through to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(data.text ? `${data.text} ${data.url}` : data.url);
      setCopied(done);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      // clipboard access denied -- nothing more to do silently; the address
      // bar itself already reflects this URL, so it can be copied by hand
    }
  };

  /** This team's link: whoever opens it sees this team. */
  const copyLink = () =>
    share(
      { url: `${window.location.origin}${window.location.pathname}?team=${teamId}`, title: teamName ? `${teamName} on GafferFPL` : "GafferFPL" },
      "Link copied",
    );

  /** The app's own address, with no team in it, so a friend lands on the team-ID
   * screen and sees their own squad, not this one. */
  const invite = () => share(inviteShareData(window.location.origin, window.location.pathname), "Invite copied");

  /** Closes the menu; focus goes back to its button unless something else takes it. */
  const closeMenu = (refocus = true) => {
    setMenuOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  // Opening moves focus to the first item, so the keyboard lands inside the menu.
  useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>(MENU_ITEMS)?.focus();
  }, [menuOpen]);

  // A tap or focus anywhere outside the menu closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: Event) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [menuOpen]);

  const onMenuKeyDown = (e: ReactKeyboardEvent) => {
    if (!menuOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
      return;
    }
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>(MENU_ITEMS) ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setMenuOpen(false); // Tab carries on to wherever it was going
    }
  };

  // The one place to choose the pitch style; it applies to every pitch (Live, Squad, Scenarios).
  // what the pitches actually show: 2D if 3D couldn't start on this device this visit
  const pitchView = useShownPitchView();
  const no3d = usePitch3dUnavailable();
  const fallback = usePitch3dFallback();
  const passing = usePitchAmbient();
  const reducedMotion = usePrefersReducedMotion();

  const itemClass =
    "flex h-11 w-full items-center px-4 text-left text-xs font-medium text-ink-soft hover:bg-white/5 hover:text-ink";
  return (
    <div className="relative flex shrink-0 items-center gap-2">
      {/* always mounted, only its text changes, so screen readers announce it. A small toast under the
          menu, not beside it: beside it, it pushed the header (and the page) wider than a 360px phone */}
      <span
        role="status"
        className={`pointer-events-none absolute right-0 top-full z-40 mt-1 whitespace-nowrap rounded-md text-xs font-medium text-[var(--accent)] ${copied ? "border border-line bg-[var(--bg-2)] px-2 py-1" : ""}`}
      >
        {copied}
      </span>
      <div className="relative" ref={menuRef} onKeyDown={onMenuKeyDown}>
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? "team-menu" : undefined}
          aria-label="Team options"
          data-testid="team-menu-button"
          onClick={() => setMenuOpen((v) => !v)}
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line text-ink-soft transition-colors hover:border-border-strong"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
        {menuOpen && (
          <div
            id="team-menu"
            role="menu"
            aria-label="Team options"
            className="absolute right-0 top-12 z-40 min-w-48 overflow-hidden rounded-xl border border-line bg-[var(--bg-2)] shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                closeMenu();
                void copyLink();
              }}
            >
              Copy link
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                closeMenu();
                void invite();
              }}
            >
              Invite a friend
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                onChangeTeam();
                closeMenu(false);
              }}
            >
              Change team
            </button>
            <div role="separator" className="border-t border-line" />
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={pitchView === "3d"}
              className={itemClass}
              onClick={() => setPitchView(pitchView === "3d" ? "2d" : "3d")}
              title={no3d ? (fallback === "slow" ? "3D was too slow on this device. Tap to try again." : "3D couldn't start on this device. Tap to try again.") : undefined}
            >
              <span className="flex-1">{no3d ? (fallback === "slow" ? "3D pitch (too slow here)" : "3D pitch (not available here)") : "3D pitch"}</span>
              <span aria-hidden className="text-ink-faint">{no3d ? "Retry" : pitchView === "3d" ? "On" : "Off"}</span>
            </button>
            {pitchView === "3d" && !reducedMotion && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={passing}
                title="The ball goes round the pitch while nobody is selected. Switch off to save battery."
                className={itemClass}
                onClick={() => setPitchAmbient(!passing)}
              >
                <span className="flex-1">Ball passing</span>
                <span aria-hidden className="text-ink-faint">{passing ? "On" : "Off"}</span>
              </button>
            )}
            {pitchView === "3d" && !reducedMotion && (
              <button
                type="button"
                role="menuitem"
                className={`${itemClass} !h-auto py-2.5`}
                onClick={() => {
                  closeMenu();
                  void allowShake().then(shakePlayers);
                }}
              >
                <span>
                  Shake the players
                  <span className="mt-0.5 block max-w-56 font-normal leading-snug text-ink-faint">Or shake your phone. Tap the ball to blast it, double-tap a player for keepy-uppies.</span>
                </span>
              </button>
            )}
            <div role="separator" className="border-t border-line" />
            {onModel && (
              <button
                type="button"
                role="menuitem"
                className={itemClass}
                onClick={() => {
                  closeMenu(false);
                  onModel();
                }}
              >
                Model track record
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                closeMenu();
                void onReport().then((ok) => {
                  // the menu has closed, so say either way
                  setCopied(ok ? "Details copied" : "Couldn't copy");
                  setTimeout(() => setCopied(""), 2500);
                });
              }}
            >
              Report a problem
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                closeMenu(false);
                onAbout();
              }}
            >
              About GafferFPL
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Whose team this page shows (one text line), plus the team-ID field when
 * "Change team" is chosen from the header menu. */
function TeamIdBar({
  teamId,
  teamName,
  managerName,
  onChange,
  onReset,
  editing,
  setEditing,
  focusTick,
  loading,
  slow,
  error,
}: {
  teamId: string;
  teamName?: string;
  managerName?: string;
  onChange: (id: string) => void;
  onReset: () => void;
  editing: boolean;
  setEditing: (v: boolean) => void;
  focusTick: number;
  loading: boolean;
  slow: boolean;
  error: string | null;
}) {
  const [draft, setDraft] = useState("");
  const [rejected, setRejected] = useState(""); // why what was typed or pasted left the field empty
  const hint = draft ? (isValidTeamIdInput(draft) ? "" : INVALID_TEAM_ID_MESSAGE) : rejected;
  const inputRef = useRef<HTMLInputElement>(null);
  // "Change team" again while the field is open: keep it open and put focus in it
  useEffect(() => {
    if (focusTick > 0) inputRef.current?.focus();
  }, [focusTick]);

  return (
    <div className="space-y-2 px-1 pb-1 pt-1.5" data-testid="team-bar">
      <p className="truncate text-xs text-ink-soft">
        {loading ? (
          "Loading…"
        ) : (
          <>
            <span className="text-ink-faint">Viewing </span>
            <span className="font-semibold text-ink">
              {teamName ? `${teamName} (${managerName})` : `team ${teamId}`}
            </span>
          </>
        )}
      </p>
      {error && (
        <p role="alert" className="text-xs text-[var(--danger)]">
          {error}
        </p>
      )}
      {/* always in the page, only its text changes, so screen readers announce it */}
      <p role="status" className={loading && slow ? "text-xs text-ink-soft" : "sr-only"}>
        {loading && slow ? SLOW_LOAD_NOTE : ""}
      </p>
      {editing && hint && (
        <p id="team-id-bar-hint" role="status" className="text-xs text-ink-soft">
          {hint}
        </p>
      )}
      {editing && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={draft}
            onChange={(e) => {
              setDraft(cleanTeamIdInput(e.target.value));
              setRejected(rejectedInputHint(e.target.value));
            }}
            placeholder="Team ID"
            inputMode="numeric"
            aria-label="Team ID"
            aria-describedby={hint ? "team-id-bar-hint" : undefined}
            ref={inputRef}
            autoFocus
            className="h-11 w-36 rounded-lg border border-line bg-[var(--bg-2)] px-2.5 text-xs text-ink placeholder:text-ink-faint focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            className="inline-flex h-11 items-center rounded-full bg-[var(--accent)] px-4 text-xs font-bold text-[var(--bg-0)] transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!isValidTeamIdInput(draft) || loading}
            onClick={() => {
              onChange(draft);
              setEditing(false);
              setDraft("");
            }}
          >
            View
          </button>
          <button
            className="inline-flex h-11 items-center rounded-lg px-2.5 text-xs text-ink-soft"
            onClick={() => {
              setDraft("");
              setRejected("");
              setEditing(false);
            }}
          >
            Cancel
          </button>
          <button
            className="inline-flex h-11 items-center rounded-lg px-2.5 text-xs text-ink-faint underline"
            onClick={() => {
              setDraft("");
              setRejected("");
              setEditing(false);
              onReset();
            }}
          >
            Forget this team
          </button>
        </div>
      )}
    </div>
  );
}

/** Shown only while viewing a team via a shared `?team=` link that differs
 * from (or hasn't yet been saved as) this browser's own saved team --
 * says so rather than silently treating a link as "now your default", and
 * offers the way to your own team. The line above it names the team. */
function SharedLinkBanner({
  hasOwnTeam,
  onMakeMine,
  onMyTeam,
}: {
  /** this browser already has a saved team to go back to */
  hasOwnTeam: boolean;
  onMakeMine: () => void;
  /** back to the saved team, or the team-ID screen for someone who has none yet */
  onMyTeam: () => void;
}) {
  return (
    <div className="mx-1 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/40 bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] px-3 py-2 text-xs">
      <span className="text-ink">Opened from a shared link</span>
      <span className="flex flex-wrap gap-2">
        {/* a friend who opened someone else's link most likely wants their own squad, so that comes first */}
        <button
          type="button"
          onClick={onMyTeam}
          className="inline-flex h-11 items-center rounded-lg bg-[var(--accent)] px-3 font-bold text-[var(--bg-0)]"
        >
          {hasOwnTeam ? "Back to my team" : "See my team"}
        </button>
        <button
          type="button"
          onClick={onMakeMine}
          className="inline-flex h-11 items-center rounded-lg border border-line px-2.5 font-medium text-ink-soft transition-colors hover:border-border-strong"
        >
          Make this mine
        </button>
      </span>
    </div>
  );
}

/** Warns when the forecast is older than a daily rebuild should ever leave it:
 * the squad, scenarios and any saved transfers on screen are then out of date,
 * and nothing else in the app says so. "Now" is read after mount -- this page
 * is built statically, so a server-side clock would be frozen at build time. */
function StaleForecastBanner({ generatedAt, guest }: { generatedAt: string; guest: boolean }) {
  const [nowMs, setNowMs] = useState<number | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setNowMs(Date.now()), 0);
    return () => clearTimeout(id);
  }, []);

  const hours = nowMs == null ? null : forecastAgeHours(generatedAt, nowMs);
  if (hours == null || hours < STALE_AFTER_HOURS) return null;
  return (
    <div
      role="status"
      className="mx-1 mt-3 rounded-lg border border-[var(--warn)]/40 bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-2 text-xs text-ink"
    >
      <span className="font-semibold text-[var(--warn)]">Forecast is {describeAge(hours)} old.</span>{" "}
      <span className="text-ink-soft">
        {guest
          ? `Saved ${sgDateTime(generatedAt)}. We couldn't refresh it from FPL, so your squad and scenarios could be out of date.`
          : `Last rebuilt ${sgDateTime(generatedAt)}. The daily rebuild may be failing, so your squad, scenarios and any saved transfers could be out of date.`}
      </span>
    </div>
  );
}

/** Shown over a forecast saved on this phone when FPL couldn't be asked for a fresh one. */
function SavedForecastNote({ text }: { text: string }) {
  return (
    <div
      role="status"
      data-testid="saved-forecast-note"
      className="mx-1 mt-3 rounded-lg border border-[var(--warn)]/40 bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-2 text-xs text-ink-soft"
    >
      {text}
    </div>
  );
}

/** What a returning guest sees while their team loads, instead of the team-ID screen:
 * the same dimmed page shape, a line saying whose team it is, and the slow-load note. `id` is
 * null for the instant before the saved team has been read. */
function TeamLoadingSkeleton({ id, slow }: { id: string | null; slow: boolean }) {
  return (
    <div data-testid="team-loading">
      <Header subtitle={id ? `Team ${id}` : "GW —"} />
      <Shell>
        <div className="space-y-3 py-4">
          <p role="status" className="px-1 text-xs text-ink-soft">
            {id ? `Loading team ${id}…` : ""}
            {id && slow ? ` ${SLOW_LOAD_NOTE}` : ""}
          </p>
          <div aria-hidden className="motion-safe:animate-pulse space-y-3">
            <div className="h-24 rounded-xl border border-line bg-[var(--bg-2)]" />
            <div className="h-64 rounded-xl border border-line bg-[var(--bg-2)]" />
            <div className="h-24 rounded-xl border border-line bg-[var(--bg-2)]" />
          </div>
        </div>
      </Shell>
    </div>
  );
}

/** First-visit gate: shown whenever no team ID cookie exists yet, instead of
 * silently defaulting to this app's own team -- a visitor's dashboard should
 * never look like it's showing their team when it's actually someone else's
 * (KTD-style "don't assume" per the vault's own working rules). */
function TeamIdGate({
  onSubmit,
  onAbout,
  loading,
  slow,
  error,
}: {
  onSubmit: (id: string) => void;
  onAbout: () => void;
  loading: boolean;
  slow: boolean;
  error: string | null;
}) {
  const [draft, setDraft] = useState("");
  const valid = isValidTeamIdInput(draft);
  const [rejected, setRejected] = useState(""); // why what was typed or pasted left the field empty
  const hint = draft ? (valid ? "" : INVALID_TEAM_ID_MESSAGE) : rejected;
  return (
    <>
      {/* Dimmed backdrop -- deliberately generic chrome, never this app's own
       * squad, so a first-time visitor never sees "someone's" data behind
       * the prompt and mistakes it for a preview of their own. */}
      <div aria-hidden className="pointer-events-none select-none blur-[2px] opacity-40">
        <Header subtitle="GW — · enter a team ID to begin" />
        <Shell>
          <div className="space-y-3 py-4">
            <div className="h-24 rounded-xl border border-line bg-[var(--bg-2)]" />
            <div className="h-24 rounded-xl border border-line bg-[var(--bg-2)]" />
            <div className="h-24 rounded-xl border border-line bg-[var(--bg-2)]" />
          </div>
        </Shell>
      </div>

      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-4">
        <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-2xl border border-line bg-[var(--bg-1)] p-6 shadow-xl">
          <div className="flex flex-col items-center gap-3 text-center">
            <h2 className="text-lg font-semibold text-ink">Enter your FPL team ID</h2>
            <p className="text-xs text-ink">
              GafferFPL is a Fantasy Premier League decision tool for managers: it forecasts your next
              gameweek, picks your captain and tests transfers against your own squad.
            </p>
            <p className="text-xs text-ink-soft">
              Anyone can look up their own team and plan transfers. Your plan stays on your
              phone and is never sent anywhere.
            </p>
            <div className="w-full rounded-lg border border-line px-3 py-2 text-left text-xs text-ink-soft" data-testid="find-team-id">
              <p className="font-medium text-ink">Finding your team ID</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>Open fantasy.premierleague.com in your browser and sign in.</li>
                <li>Tap <span className="text-ink">Points</span>.</li>
                <li>
                  Copy the page address and paste it below. The ID is the number after /entry/, as in
                  …/entry/<span className="text-ink">123456</span>/event/12.
                </li>
              </ol>
            </div>
            <div className="flex w-full gap-2">
              <input
                value={draft}
                onChange={(e) => {
                  setDraft(cleanTeamIdInput(e.target.value));
                  setRejected(rejectedInputHint(e.target.value));
                }}
                placeholder="Team ID or link"
                // numeric keypad for typing; a pasted Points page link still works (cleanTeamIdInput picks the ID out)
                inputMode="numeric"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter" && valid && !loading) onSubmit(draft);
                }}
                aria-label="FPL team ID"
                aria-describedby={hint ? "team-id-hint" : undefined}
                className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-[var(--bg-2)] px-3 text-sm text-ink placeholder:text-ink-faint focus:border-[var(--accent)] focus:outline-none"
              />
              {/* h-11 (44px, adapt.md's minimum touch target) here too --
               * this is the very first tap a new visitor makes. */}
              <button
                className="inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-lg bg-[var(--accent)] px-3 text-sm font-bold text-[var(--bg-0)] transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!valid || loading}
                onClick={() => onSubmit(draft)}
              >
                {loading ? "Loading…" : "View squad"}
              </button>
            </div>
            {hint && !loading && (
              <span id="team-id-hint" role="status" className="text-xs text-ink-soft">
                {hint}
              </span>
            )}
            <span role="status" className={loading && slow ? "text-xs text-ink-soft" : "sr-only"}>
              {loading && slow ? SLOW_LOAD_NOTE : ""}
            </span>
            {error && (
              <span role="alert" className="text-xs text-[var(--danger)]">
                {error}
              </span>
            )}
            <button
              type="button"
              onClick={onAbout}
              className="inline-flex min-h-11 items-center text-xs text-ink-faint underline"
            >
              About GafferFPL and what it keeps
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/* The section bars' links: the long screens, in page order. Only the ones on the page show. */
const NEXT_SECTIONS: Section[] = [
  { id: "glance", label: "Glance", selectors: ["[data-testid='next-digest']"] },
  { id: "pitch", label: "Pitch", selectors: ["[data-testid='next-pitch']"] },
  { id: "fixtures", label: "Fixtures", selectors: ["[data-testid='fixture-ticker']"] },
  { id: "captain", label: "Captain", selectors: ["[data-testid='captain-fold']"] },
];
const NOW_SECTIONS: Section[] = [
  { id: "live", label: "Live", selectors: ["[data-testid='live-panel']"] },
  { id: "now-field", label: "Vs field", selectors: ["[data-testid='vs-field']"] },
  { id: "recap", label: "Recap", selectors: ["[data-testid='recap']"] },
  { id: "season", label: "Season", selectors: ["[data-testid='season-stats']"] },
  { id: "history", label: "History", selectors: ["[data-testid='history']"] },
];
const SCENARIO_SECTIONS: Section[] = [
  { id: "transfers", label: "Transfers", selectors: ["[data-testid='scenarios-top']"] },
  { id: "vs", label: "Vs Top 1k", selectors: ["[data-testid='next-vs-field']"] },
  { id: "plan", label: "Plan", selectors: ["[data-testid='multi-week-plan']"] },
  { id: "chips", label: "Chips", selectors: ["[data-testid='chip-timing']"] },
  { id: "teams", label: "Fixtures", selectors: ["[data-testid='team-fixtures']"] },
  { id: "log", label: "Log transfer", selectors: ["[aria-controls='transfer-form-body']"] },
];

export default function AppShell({
  initialForecast,
  poolDeferred = false,
  bootstrap,
  initialOverrides,
  pitchLooks,
  pitchKits,
  footer,
  build,
  lastKickoffs,
  fieldNext,
  fieldOverall,
  modelRecord,
  armband,
  transferPayback,
}: {
  initialForecast: Forecast;
  /** The Top 1k field for next week: last week's EO with this week's xP (see loadFieldNext). */
  fieldNext?: FieldNext | null;
  /** The same for FPL's overall sample (~500 random managers): the chance to beat the week's average. */
  fieldOverall?: FieldNext | null;
  /** the model vs the baseline on real points, week by week (the same for every team) */
  modelRecord?: ModelRecord | null;
  /** the owner's armband vs the model's pick from the same XI, each week (owner only) */
  armband?: ArmbandVsModel | null;
  /** the owner's transfers: players in vs out over the next three weeks (owner only) */
  transferPayback?: TransferPayback | null;
  /** The page left the owner's pool out (it is 84% of the forecast); fetch it from /api/pool after mount. */
  poolDeferred?: boolean;
  bootstrap: BootstrapSnapshot;
  initialOverrides: OverridesFile | null;
  /** Per-player height, skin and hair, and club kits, for the 3D Squad pitch. */
  pitchLooks?: PitchLooks;
  pitchKits?: PitchKits;
  footer: ReactNode;
  /** Short commit id of this deploy, shown in About so a problem report can name it. */
  build?: string | null;
  /** last kickoff of each gameweek, from the fixtures snapshot (picks the Team tab's opening half) */
  lastKickoffs?: Record<number, string>;
}) {
  const [aboutOpen, setAboutOpen] = useState(false);
  // Focus goes back to what opened About. From Team options that item is gone with the closed menu,
  // so it goes to the Team options button instead.
  const aboutOpener = useRef<HTMLElement | null>(null);
  const openAbout = useCallback(() => {
    aboutOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAboutOpen(true);
  }, []);
  // stable, so BottomSheet's focus effect doesn't re-run (and steal focus) on every re-render
  const closeAbout = useCallback(() => {
    setAboutOpen(false);
    const back = aboutOpener.current?.isConnected
      ? aboutOpener.current
      : document.querySelector<HTMLElement>("[data-testid=team-menu-button]");
    back?.focus();
  }, []);
  /* What "Report a problem" copies, read at the moment it's asked for (refs synced below). */
  const teamIdRef = useRef<string | null>(null);
  const forecastRef = useRef<Forecast | null>(null);
  const reportContext = () => ({ teamId: teamIdRef.current, build, forecast: forecastRef.current });
  const [modelOpen, setModelOpen] = useState(false);
  const closeModel = useCallback(() => {
    setModelOpen(false);
    document.querySelector<HTMLElement>("[data-testid='team-menu-button']")?.focus();
  }, []);
  const aboutSheet = aboutOpen ? (
    <AboutSheet build={build} onClose={closeAbout} onReport={() => copyProblemReport(reportContext())} />
  ) : null;
  // `null` means "no team ID cookie yet" -- shown as a prompt, never
  // defaulted to this app's own team, so a stranger's first visit never
  // looks like it's showing them their own squad when it isn't.
  const [teamId, setTeamId] = useState<string | null>(null);
  // The Vs the field league list (and its chosen league) belong to one team: forget them on a switch,
  // or the picker would offer the previous team's leagues.
  const lastTeamId = useRef<string | null>(null);
  useEffect(() => {
    if (teamId == null) return;
    if (lastTeamId.current != null && lastTeamId.current !== teamId) {
      removeItem(LEAGUE_LIST_KEY);
      removeItem(LEAGUE_ID_KEY);
      removeItem(WATCHED_LEAGUES_KEY);
    }
    lastTeamId.current = teamId;
  }, [teamId]);
  // Mirrors the *saved* cookie (independent of `teamId`, which is whatever's
  // currently being viewed) -- lets a shared `?team=` link be viewed without
  // silently overwriting the browser's own saved team.
  const [savedTeamId, setSavedTeamId] = useState<string | null>(null);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  // The owner's forecast as it should be installed: the page's copy, plus the pool once /api/pool answers.
  const ownerForecast = useRef<Forecast>(initialForecast);

  // An out-of-date forecast asks the server to rebuild it. Nothing waits for the answer: the new one
  // shows up on a later visit, like any rebuild.
  useEffect(() => {
    if (!rebuildDue(Date.now(), initialForecast.generatedAt, initialForecast.deadlineTime)) return;
    fetch("/api/rebuild/due", { method: "POST", keepalive: true }).catch(() => {});
  }, [initialForecast]);

  const [ownerPoolLoaded, setOwnerPoolLoaded] = useState(!poolDeferred);
  useEffect(() => {
    teamIdRef.current = teamId;
    forecastRef.current = forecast;
  }, [teamId, forecast]);
  // Whether matches are live right now (reported by the Live tab), so the
  // recap card can fold itself away while there's football to watch.
  const [liveActive, setLiveActive] = useState(false);
  // Whether every match of the live gameweek is over (the Live tab's first poll); null until it answers.
  const [liveWeek, setLiveWeek] = useState<{ gameweek: number; allFinished: boolean } | null>(null);
  const [liveScore, setLiveScore] = useState<LiveScore | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A guest forecast can take ~10s on a cold start: after a few seconds say so.
  const [slow, setSlow] = useState(false);
  // Set when the forecast on screen is the copy saved on this phone because the refresh failed.
  const [savedNote, setSavedNote] = useState<string | null>(null);
  // Start-up: the saved team (cookie or ?team=) can only be read in the browser, so until the first
  // look the page shows a loading skeleton, never the team-ID screen. That screen appears only
  // when nothing is saved, or when loading the saved team failed (with the reason).
  const [boot, setBoot] = useState<{ done: boolean; id: string | null }>({ done: false, id: null });
  // Saved transfers waiting for the next rebuild. `null` until one is saved or
  // removed this visit, when the committed file's list is used. Shared by the
  // transfer form, the pitch's replace sheet and the deadline banner.
  const [pendingEdited, setPendingEdited] = useState<PendingTransfer[] | null>(null);

  const isGuest = teamId !== OWNER_TEAM_ID;
  // True only while looking at a team that differs from what's saved --
  // i.e. an unsaved `?team=` link, not a manual switch via TeamIdBar (which
  // always saves immediately, same as before this phase).
  const isViewingSharedLink = teamId != null && teamId !== savedTeamId;
  // Pending-transfer display is an owner-only convenience (it reads this
  // app's own committed overrides) -- hidden rather than shown wrong for a
  // guest lookup. Chip status is per team and rides in the forecast itself.
  const overrides = isGuest ? null : initialOverrides;
  // A guest's own plan: transfers saved on this phone only (localStorage), keyed by team and the
  // forecast's week. Read after mount (the server render has no storage) and again on a team switch.
  const [phonePlan, setPhonePlan] = useState<{ key: string; transfers: PendingTransfer[] }>({ key: "", transfers: [] });
  const phonePlanKey = isGuest && teamId && forecast ? `${teamId}:${forecast.targetGameweek}:${forecast.deadlineTime ?? ""}` : "";
  useEffect(() => {
    if (!phonePlanKey || !teamId || !forecast) return;
    const week = { gameweek: forecast.targetGameweek, deadline: forecast.deadlineTime ?? null };
    const t = setTimeout(() => setPhonePlan({ key: phonePlanKey, transfers: readPhoneTransfers(teamId, week) }));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key carries team, week and cutoff
  }, [phonePlanKey]);

  // Only the newest lookup may touch state: switching team or resetting mid-load must
  // not be undone by a request the person has already walked away from.
  const requestSeq = useRef(0);
  const inFlight = useRef<AbortController | null>(null);

  // Fetch the owner's deferred pool once, after the first paint. It is merged into whatever owner
  // forecast is showing, and kept for later switches back to the owner. One retry; without it the app
  // still works, the transfer tools and fixture views just have no pool to read.
  useEffect(() => {
    if (ownerPoolLoaded) return;
    let cancelled = false;
    const load = async (attempt: number) => {
      try {
        const res = await fetch("/api/pool");
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { gameweek: number | null; generatedAt: string | null; pool: Forecast["pool"] };
        if (cancelled) return;
        // only the pool of the very forecast this page was served with (a deploy in between must not mix two models)
        if (body.generatedAt !== initialForecast.generatedAt || body.gameweek !== initialForecast.targetGameweek || !Array.isArray(body.pool)) return;
        ownerForecast.current = { ...initialForecast, pool: body.pool };
        setOwnerPoolLoaded(true);
        // into the owner forecast if it is showing (a guest's own forecast has its own generatedAt and pool)
        setForecast((f) => (f && f.generatedAt === initialForecast.generatedAt && f.targetGameweek === initialForecast.targetGameweek ? { ...f, pool: body.pool } : f));
      } catch {
        if (!cancelled && attempt === 0) setTimeout(() => void load(1), 3000);
      }
    };
    void load(0);
    return () => {
      cancelled = true;
    };
  }, [ownerPoolLoaded, initialForecast]);

  const loadTeam = async (id: string, opts: { save?: boolean; quiet?: boolean } = {}) => {
    const save = opts.save ?? true;
    const seq = ++requestSeq.current;
    inFlight.current?.abort();
    inFlight.current = null;
    if (id === OWNER_TEAM_ID) {
      if (save) setClientTeamId(OWNER_TEAM_ID);
      setTeamId(OWNER_TEAM_ID);
      if (save) setSavedTeamId(OWNER_TEAM_ID);
      setForecast(ownerForecast.current);
      setError(null);
      setUrlTeamId(OWNER_TEAM_ID);
      return;
    }
    if (!isValidTeamIdInput(id)) {
      // a stale bad cookie or ?team= value is not something the person just typed
      setLoading(false);
      if (!opts.quiet) setError(INVALID_TEAM_ID_MESSAGE);
      return;
    }
    setLoading(true);
    setError(null);
    setSavedNote(null);
    setSlow(false);
    // A returning guest sees the copy saved on this phone straight away; the refresh below replaces it.
    const cached = await readCachedForecast(id);
    if (seq !== requestSeq.current) return;
    if (cached) {
      if (save) {
        setClientTeamId(id);
        setSavedTeamId(id);
      }
      setTeamId(id);
      setForecast(cached.forecast);
      setUrlTeamId(id);
    }
    const slowTimer = setTimeout(() => setSlow(true), SLOW_LOAD_AFTER_MS);
    // api/forecast.py fits the same model the daily cron does, live, on a
    // cold container -- measured ~8s+ for that alone, before the FPL API
    // round trips. 45s gives real cold starts room while still surfacing a
    // clear message instead of leaving "Loading…" up forever if something
    // is actually stuck (a hung Vercel Function, a dropped connection).
    const controller = new AbortController();
    inFlight.current = controller;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_TIMEOUT_MS);
    try {
      const res = await fetch(`/api/forecast?teamId=${id}`, { signal: controller.signal });
      const text = await res.text();
      let json: (Forecast & { error?: unknown; fplRefused?: unknown }) | null = null;
      try {
        json = JSON.parse(text);
      } catch {
        // handled below: an unreadable body is reported by status
      }
      if (seq !== requestSeq.current) return;
      if (!res.ok || !json) {
        const fromApp = !!json && typeof json.error === "string";
        throw new ForecastRequestError(forecastErrorMessage(res.ok ? 502 : res.status, id, fromApp, !res.ok && json?.fplRefused === true));
      }
      if (save) {
        setClientTeamId(id);
        setSavedTeamId(id);
      }
      setTeamId(id);
      setForecast(json);
      setUrlTeamId(id);
      void saveCachedForecast(id, json);
    } catch (err) {
      if (seq !== requestSeq.current) return; // abandoned by the person, not a failure
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      recordError(
        "forecast",
        isAbort && timedOut ? TIMEOUT_MESSAGE : err instanceof ForecastRequestError ? err.message : NETWORK_MESSAGE,
      );
      if (cached) {
        // keep what's on screen; say what it is instead of replacing it with an error
        const offline = !(err instanceof ForecastRequestError) && !(isAbort && timedOut);
        setSavedNote(
          savedForecastNote(
            { savedAt: cached.savedAt, targetGameweek: cached.forecast.targetGameweek, deadlineTime: cached.forecast.deadlineTime },
            Date.now(),
            offline,
          ),
        );
        return;
      }
      setError(
        isAbort && timedOut
          ? TIMEOUT_MESSAGE
          : err instanceof ForecastRequestError
            ? err.message
            : NETWORK_MESSAGE,
      );
    } finally {
      clearTimeout(timeout);
      clearTimeout(slowTimer);
      if (seq === requestSeq.current) {
        inFlight.current = null;
        setSlow(false);
        setLoading(false);
      }
    }
  };

  const resetTeam = () => {
    requestSeq.current++; // anything still in flight is now stale
    inFlight.current?.abort();
    inFlight.current = null;
    setLoading(false);
    setSlow(false);
    if (teamId) void clearCachedForecast(teamId);
    setSavedNote(null);
    setClientTeamId(null);
    setUrlTeamId(null);
    setTeamId(null);
    setSavedTeamId(null);
    setForecast(null);
    setError(null);
  };

  const makeThisMyTeam = () => {
    if (!teamId) return;
    setClientTeamId(teamId);
    setSavedTeamId(teamId);
  };

  // On mount only: a `?team=` link takes precedence over the saved cookie
  // (viewed without being saved, unless it happens to match the cookie
  // already); otherwise pick up whatever a previous visit saved, so a
  // refresh survives without the (static) page itself knowing about it
  // server-side. Deferred one tick (matching LiveTracker's own first-poll
  // pattern) so loadTeam's setState lands after mount, not synchronously
  // inside the effect.
  useEffect(() => {
    const urlTeam = getUrlTeamId();
    const stored = getClientTeamId();
    const toLoad = urlTeam ?? stored;
    const t = setTimeout(() => {
      if (!toLoad) {
        setBoot({ done: true, id: null });
        return;
      }
      setBoot({ done: false, id: toLoad });
      setSavedTeamId(stored);
      void loadTeam(toLoad, { save: toLoad === stored, quiet: true }).finally(() => setBoot({ done: true, id: toLoad }));
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Your squad as FPL has it now. The forecast starts from the squad you held when the last gameweek
  // finished, so a transfer made since then is missing from it; the Squad pitch uses this to show it.
  const [teamFocusTick, setTeamFocusTick] = useState(0); // bumps on each "Change team" so the field takes focus even if already open
  const [teamEditing, setTeamEditing] = useState(false); // the header menu's "Change team" opens the team-ID field
  const [liveFeed, setLiveFeed] = useState<{ teamId: string; builtAt: string; feed: LiveSquadFeed } | null>(null);
  const forecastBuiltAt = forecast?.generatedAt;
  useEffect(() => {
    if (!teamId || !forecastBuiltAt) return;
    let stale = false;
    // `squad=1` asks for just the squad (a light request); the browser tests also use it to tell this call from the Live tab's
    const qs = teamId !== savedTeamId ? `?squad=1&teamId=${teamId}` : "?squad=1";
    fetch(`/api/live${qs}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { gameweek?: number; chip?: string | null; squad?: { id: number; position: string }[] } | null) => {
        if (stale) return;
        setLiveFeed(
          json?.squad && typeof json.gameweek === "number"
            ? { teamId, builtAt: forecastBuiltAt, feed: { gameweek: json.gameweek, chip: json.chip ?? null, squad: json.squad } }
            : null,
        );
      })
      .catch(() => {
        if (!stale) setLiveFeed(null);
      });
    return () => {
      stale = true;
    };
  }, [teamId, savedTeamId, forecastBuiltAt]);
  // only ever compared with the team and forecast it was fetched for
  const liveSquad =
    forecast && liveFeed && liveFeed.teamId === teamId && liveFeed.builtAt === forecast.generatedAt
      ? usableLiveSquad(liveFeed.feed, forecast.basedOnGameweek)
      : null;

  if (!teamId || !forecast) {
    if (!boot.done) return <TeamLoadingSkeleton id={boot.id} slow={slow} />;
    return (
      <>
        <TeamIdGate onSubmit={loadTeam} onAbout={openAbout} loading={loading} slow={slow} error={error} />
        {aboutSheet}
      </>
    );
  }

  // saved for this forecast's week, and not plans for a week whose deadline has since passed
  const committedPending: PendingTransfer[] =
    overrides && overrides.basedOnGw === forecast.basedOnGameweek ? liveTransfers(overrides.transfers, forecast.overridesCutoff) : [];
  // one filter for both: an undo hands back the whole file, which can still hold void ones
  const pendingTransfers = isGuest
    ? phonePlan.key === phonePlanKey
      ? phonePlan.transfers
      : []
    : liveTransfers(pendingEdited ?? committedPending, forecast.overridesCutoff);
  const squadIds = new Set(forecast.squad.players.map((p) => p.id)); // the fifteen this forecast was built for
  // The app's own team saves to the server (the route enforces it); any other team saves a plan
  // on this phone only (Nat, 11 Dec).
  const transferTools: TransferTools = isGuest
    ? {
        basedOnGw: forecast.basedOnGameweek,
        cutoff: forecast.overridesCutoff ?? null,
        bank: forecast.squad.bank,
        pool: forecast.pool ?? [],
        poolReady: true,
        allPlayers: bootstrap.players,
        pending: pendingTransfers,
        onPendingChange: (next) => setPhonePlan({ key: phonePlanKey, transfers: next }),
        store: phoneStore(teamId, { gameweek: forecast.targetGameweek, deadline: forecast.deadlineTime ?? null }),
      }
    : {
        basedOnGw: forecast.basedOnGameweek,
        cutoff: forecast.overridesCutoff ?? null,
        bank: forecast.squad.bank,
        pool: forecast.pool ?? [],
        // false while the owner's full pool is still on its way (only saved-transfer rows are in yet)
        poolReady: !(teamId === OWNER_TEAM_ID && !ownerPoolLoaded),
        allPlayers: bootstrap.players,
        pending: pendingTransfers,
        onPendingChange: setPendingEdited,
        store: serverStore(forecast.basedOnGameweek, forecast.overridesCutoff ?? null),
      };

  const liveTab = (
    <>
      <SectionBar label="This season sections" sections={NOW_SECTIONS} />
      <LiveTracker
        key={teamId ?? "none"} // a new team starts fresh: its own live feed and its own leagues in Vs the field
        teamId={isViewingSharedLink ? teamId : null}
        players={bootstrap.players}
        onActive={setLiveActive}
        onWeek={setLiveWeek}
        onScore={setLiveScore}
      />
      {/* keyed by team: its cache and fetch don't see a cookie-only team change ("Change team"
          keeps the teamId prop null), so a new team gets a fresh card, not the old team's recap */}
      <RecapCard key={teamId ?? "none"} teamId={isViewingSharedLink ? teamId : null} collapsed={liveActive} history={forecast.history} />
      {/* Now is "how am I doing": the season and its history sit under the live week (Nat, 11 Dec) */}
      {forecast.history && <SeasonStats history={forecast.history} captainWeeks={isGuest ? null : forecast.captainHistory} armband={isGuest ? null : armband} payback={isGuest ? null : transferPayback} />}
      {forecast.history && <History history={forecast.history} />}
    </>
  );
  const leaguesTab = <LeaguesPage teamId={isViewingSharedLink ? teamId : null} />;

  const squadTab = (
    <>
      <SectionBar label="Next gameweek sections" sections={NEXT_SECTIONS} />
      {/* Next is "what to do": the answers and warnings at a glance, the model's XI, then two closed
          cards behind them. How good the model is, and Rebuild, are in the header menu (Nat, 30 Dec:
          "help the user to make critical infos, not just spam info") */}
      <NextDigest forecast={forecast} liveSquad={liveSquad} pending={transferTools.pending} pool={transferTools.pool} fieldNext={fieldNext} />
      <Pitch forecast={forecast} transferTools={transferTools} liveSquad={liveSquad} />
      <FixtureTicker forecast={forecast} liveSquad={liveSquad} pending={transferTools?.pending} pool={transferTools?.pool} />
      <CaptainShortlist forecast={forecast} liveSquad={liveSquad} pending={transferTools?.pending} pool={transferTools?.pool} fieldNext={fieldNext} />
    </>
  );

  const scenariosTab = (
    <>
      <SectionBar label="Scenarios sections" sections={SCENARIO_SECTIONS} />
      {forecast.scenarios && (
        <Scenarios
          scenarios={forecast.scenarios}
          pool={forecast.pool ?? []}
          squad={forecast.squad.players}
          forecastGw={forecast.targetGameweek}
          deadline={forecast.deadlineTime}
          upcoming={forecast.upcoming}
          chips={forecast.chips ?? null}
          vsField={<NextVsField forecast={forecast} next={fieldNext} overall={fieldOverall} />}
          guestTeam={
            isGuest
              ? {
                  squad: forecast.squad.players.map((p) => ({
                    id: p.id,
                    position: p.position,
                    team: p.team,
                    webName: p.webName,
                    price: p.price,
                    // FPL's selling price from the guest's transfer history (today's price without it)
                    sellPrice: p.sellPrice,
                  })),
                  bank: forecast.squad.bank,
                  freeTransfers: forecast.scenarios.freeTransfers.value,
                }
              : null
          }
        />
      )}

      {(forecast.pool?.length ?? 0) > 0 && !(teamId === OWNER_TEAM_ID && !ownerPoolLoaded) && (
        <TeamFixtures pool={forecast.pool} firstGameweek={forecast.targetGameweek} owned={forecast.squad.players.map((p) => p.id)} />
      )}

      {
        // collapsed, the panel is just the 44 px row: the padding lives in the body, which is hidden until opened
        <Panel className="!py-0">
          <TransferForm
            squad={forecast.squad.players}
            allPlayers={bootstrap.players}
            bank={forecast.squad.bank}
            bankNote={forecast.squad.bankNote}
            pending={pendingTransfers}
            onPendingChange={transferTools.onPendingChange}
            store={transferTools.store}
          />
        </Panel>
      }
    </>
  );

  return (
    <>
      <Header
        actions={<TeamMenu teamId={teamId} teamName={forecast.teamName} onChangeTeam={() => { setError(null); setTeamEditing(true); setTeamFocusTick((t) => t + 1); }} onAbout={openAbout} onModel={modelRecord || !isGuest ? () => setModelOpen(true) : undefined} onReport={() => copyProblemReport(reportContext())} />}
        subtitle={
          <HeaderTicker
            gameweek={forecast.targetGameweek}
            history={forecast.history}
            live={liveScore}
            fallback={
              isGuest
                ? `GW${forecast.targetGameweek} · ${forecast.teamName ?? `team ${teamId}`}`
                : `GW${forecast.targetGameweek} · from your GW${forecast.squadFromGameweek ?? forecast.basedOnGameweek} squad`
            }
          />
        }
      />
      <Shell>
        <TeamIdBar
          teamId={teamId}
          teamName={forecast.teamName}
          managerName={forecast.managerName}
          onChange={loadTeam}
          onReset={resetTeam}
          editing={teamEditing}
          setEditing={setTeamEditing}
          focusTick={teamFocusTick}
          loading={loading}
          slow={slow}
          error={error}
        />
        {savedNote ? <SavedForecastNote text={savedNote} /> : <StaleForecastBanner generatedAt={forecast.generatedAt} guest={isGuest} />}
        <DeadlineBanner
          deadline={forecast.deadlineTime}
          gameweek={forecast.targetGameweek}
          transfersIn={!isGuest && pendingTransfers.length > 0 && pendingTransfers.every((t) => squadIds.has(t.in) && !squadIds.has(t.out)) ? pendingTransfers.length : 0}
        />
        <SinceLastVisit teamId={teamId} forecast={forecast} />
        {!isGuest && (
          <TransferStatus
            transfers={pendingTransfers}
            nameOf={(id) => bootstrap.players.find((p) => p.id === id)?.webName ?? `#${id}`}
            squadIds={squadIds}
            forecastBuiltAt={forecast.generatedAt}
          />
        )}
        {isViewingSharedLink && (
          <SharedLinkBanner
            hasOwnTeam={savedTeamId != null}
            onMakeMine={makeThisMyTeam}
            onMyTeam={() => (savedTeamId ? void loadTeam(savedTeamId) : resetTeam())}
          />
        )}
        <div className="pt-1">
          <PitchDataProvider value={{ looks: pitchLooks, kits: pitchKits }}>
            <AppTabs
              tabs={[
                {
                  id: "team",
                  label: "Team",
                  content: (
                    <TeamTab
                      now={liveTab}
                      next={squadTab}
                      deadline={forecast.deadlineTime}
                      nextGameweek={forecast.targetGameweek}
                      liveWeekLastKickoff={lastKickoffs?.[forecast.targetGameweek - 1] ?? null}
                      liveWeekOver={liveWeek ? liveWeek.gameweek < forecast.targetGameweek - 1 || liveWeek.allFinished : null}
                    />
                  ),
                },
                { id: "scenarios", label: "Scenarios", content: scenariosTab },
                { id: "leagues", label: "Leagues", content: leaguesTab },
              ]}
            />
          </PitchDataProvider>
          {!isGuest && footer}
        </div>
      </Shell>
      {aboutSheet}
      {modelOpen && (
        <BottomSheet label="Forecast model" onClose={closeModel}>
          <div className="space-y-3" data-testid="model-sheet">
            <h2 className="text-base font-semibold text-ink">Forecast model</h2>
            <ModelRecordCard record={modelRecord} />
            {/* own team only */}
            {!isGuest && <RebuildButton builtAt={forecast.generatedAt} />}
          </div>
        </BottomSheet>
      )}
    </>
  );
}
