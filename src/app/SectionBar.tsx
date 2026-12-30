"use client";

import { useEffect, useRef, useState } from "react";
import { findSection, scrollToSection, stickyOffset } from "@/lib/sectionNav";

/* A sticky row of section links for the long screens (the Next half is ~4,200px at 390px, about five
 * screens; Scenarios ~1,800px). Each link scrolls to its section; the one you are reading is marked.
 * Only sections actually on the page are listed. Sticks under the site header and the tab bar. */

export type Section = { id: string; label: string; selectors: string[] };

export default function SectionBar({ sections, label }: { sections: Section[]; label: string }) {
  // starts with every section so the bar is in the first paint (no 49px jump after hydration);
  // the scan below drops the ones this team doesn't have
  const [present, setPresent] = useState<Section[]>(sections);
  const [current, setCurrent] = useState<string | null>(null);
  const anchor = useRef<HTMLSpanElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  // which sections exist in this bar's own screen (looked up in its parent, so a half that opens
  // hidden is still read), again whenever that screen's content changes (the player list arrives
  // after the first paint; some cards are only for some teams)
  useEffect(() => {
    const scope = anchor.current?.parentElement;
    if (!scope) return;
    const scan = () => {
      const next = sections.filter((s) => s.selectors.some((sel) => scope.querySelector(sel)));
      setPresent((prev) => (prev.length === next.length && prev.every((p, i) => p.id === next[i].id) ? prev : next));
    };
    scan();
    let t = 0;
    const mo = new MutationObserver(() => {
      clearTimeout(t);
      t = window.setTimeout(scan, 150);
    });
    mo.observe(scope, { childList: true, subtree: true });
    return () => {
      clearTimeout(t);
      mo.disconnect();
    };
  }, [sections]);

  // the section whose top has passed under the sticky stack is the one being read; at the foot of
  // the page the last one is, since a short last section can never scroll up to the line
  useEffect(() => {
    if (!present.length) return;
    const measure = () => {
      const nav = navRef.current;
      // the other screen's bar (off-screen pane, hidden half) has nothing to track
      if (!nav || nav.offsetParent === null || nav.closest("[inert], [hidden]")) return;
      const line = stickyOffset() + 16;
      let at: string = present[0].id;
      const doc = document.documentElement;
      if (window.scrollY > 0 && window.scrollY + window.innerHeight >= doc.scrollHeight - 2) {
        at = present[present.length - 1].id;
      } else {
        for (const sec of present) {
          const el = findSection(...sec.selectors);
          if (el && el.getBoundingClientRect().top <= line) at = sec.id;
        }
      }
      setCurrent(at);
    };
    // one frame at a time, never cancelled and re-asked on every scroll event (that churn also
    // stalled the page's fake clock in the deadline-flip e2e test)
    let raf = 0;
    let live = true;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (live) measure();
      });
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      live = false;
      window.removeEventListener("scroll", onScroll);
    };
  }, [present]);

  // keep the marked link in view inside the bar (7 links overflow 360px); scrolls only the bar
  useEffect(() => {
    const nav = navRef.current;
    const btn = current ? nav?.querySelector<HTMLElement>(`[data-testid="section-link-${current}"]`) : null;
    if (!nav || !btn) return;
    const left = btn.offsetLeft - (nav.clientWidth - btn.offsetWidth) / 2;
    nav.scrollTo({ left: Math.max(0, left), behavior: "auto" });
  }, [current]);

  if (present.length < 2) return <span ref={anchor} hidden />;
  return (
    <>
    <span ref={anchor} hidden />
    <nav
      ref={navRef}
      aria-label={label}
      data-sticky
      data-section-bar
      className="sticky z-10 -mx-4 overflow-x-auto border-b border-line px-4 [scrollbar-width:none]"
      style={{
        top: "calc(var(--sticky-header, 0px) + var(--sticky-tabs, 0px))",
        // solid enough that the cards scrolling under it can't be read through it
        background: "var(--bg-0)",
      }}
    >
      <ul className="flex gap-1 whitespace-nowrap py-0.5">
        {present.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="min-h-11 rounded-full px-3 text-xs font-semibold"
              style={
                current === s.id
                  ? { color: "var(--bg-0)", background: "var(--accent)" }
                  : { color: "var(--ink-soft)" }
              }
              aria-current={current === s.id ? "location" : undefined}
              data-testid={`section-link-${s.id}`}
              onClick={() => {
                if (scrollToSection(...s.selectors)) setCurrent(s.id);
              }}
            >
              {s.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
    </>
  );
}
