"use client";

import { useState } from "react";
import BottomSheet from "./BottomSheet";

export const ISSUES_URL = "https://github.com/natleewhee/gafferfpl/issues";

/** What the app is, where its numbers come from, and what it keeps about a
 * visitor. Opened from Team options and from the first-visit screen, so a
 * friend can read it before typing anything. Every storage line here should
 * match what the code really does: the team cookie (teamId.ts) and, in
 * localStorage, display choices (pitchView.ts, faceMode.ts, LeaguesPage), the
 * duel rival (duelClient.ts), the live feed (feedStore.ts) and recap captions
 * (RecapCard) and the last-visit record (sinceLastVisit.ts). Adding something stored? Add it here too. */
export default function AboutSheet({
  onClose,
  onReport,
  build,
}: {
  onClose: () => void;
  /** Copies the problem report (see src/lib/problemReport.ts); true once it's on the clipboard. */
  onReport?: () => Promise<boolean>;
  build?: string | null;
}) {
  const [reported, setReported] = useState<"" | "copied" | "failed">("");
  return (
    <BottomSheet label="About GafferFPL" onClose={onClose}>
      <div className="space-y-3 text-xs text-ink-soft" data-testid="about-sheet">
        <h2 className="text-base font-semibold text-ink">About GafferFPL</h2>
        <p>
          A Fantasy Premier League helper for one manager at a time: it forecasts your next gameweek, picks a captain,
          tests transfers against your own squad and tracks your live rank.
        </p>
        <section className="space-y-1">
          <h3 className="font-semibold text-ink">Where the numbers come from</h3>
          <p>
            Squads, fixtures and scores come from the public Fantasy Premier League website. Anyone&apos;s team can be
            looked up by its ID there, which is all this app does. Forecasts are a model&apos;s estimates, not
            certainties.
          </p>
          <p>
            GafferFPL is an independent project. It is not made by, endorsed by or affiliated with the Premier League or
            Fantasy Premier League.
          </p>
        </section>
        <section className="space-y-1">
          <h3 className="font-semibold text-ink">What it keeps about you</h3>
          <ul className="list-disc space-y-0.5 pl-4">
            <li>Your team ID, in a cookie in this browser for 180 days, so the app opens on your team.</li>
            <li>
              In this browser only: your display choices (2D or 3D pitch, ball passing, photos or shirts, the league
              you last opened, the leagues you watch live, whether goal alerts are on), the squads in those leagues this gameweek, the mate you last compared yourself with, this gameweek&apos;s live match events and
              recently used recap captions, the transfers you plan for another team&apos;s squad (cleared at each
              deadline), a short record of your last visit&apos;s forecast so the app can say
              what changed, and a saved copy of your latest forecast (the last two teams you looked up) so the app
              can still show your squad when FPL isn&apos;t answering. It stays on your phone and is never sent
              anywhere.
            </li>
            <li>No account, no email, no tracking or advertising cookies.</li>
            <li>
              The site&apos;s host (Vercel) keeps standard request logs for a short time, including IP addresses and
              the team IDs in the addresses requested. The app itself saves no list of teams looked up; a forecast
              is cached for up to about an hour so it loads fast next time.
            </li>
          </ul>
          <p>To clear it all, clear this site&apos;s data in your browser settings.</p>
        </section>
        <section className="space-y-1">
          <h3 className="font-semibold text-ink">Something wrong?</h3>
          {onReport && (
            <>
              <p>Copy the details of what&apos;s on your screen, then paste them to whoever sent you the app.</p>
              <button
                type="button"
                onClick={() => void onReport().then((ok) => setReported(ok ? "copied" : "failed"))}
                className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 font-medium text-ink"
              >
                Copy problem details
              </button>
              <p role="status" className="min-h-4">
                {reported === "copied" ? "Copied. Add what happened, then paste it in a message." : reported === "failed" ? "Your browser didn't allow copying." : ""}
              </p>
            </>
          )}
          <p>
            <a
              href={ISSUES_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center font-medium text-[var(--accent)] underline"
            >
              Or report it on GitHub
            </a>
          </p>
        </section>
        {build && <p className="font-mono text-ink-faint">build {build}</p>}
      </div>
    </BottomSheet>
  );
}
