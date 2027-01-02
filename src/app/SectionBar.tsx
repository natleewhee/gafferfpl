"use client";

import { useEffect, useRef, useState } from "react";
import { findSection, jumpInProgress, scrollToSection, stickyOffset } from "@/lib/sectionNav";

/* A sticky row of section links for the long screens (the Next half is ~4,200px at 390px, about five
 * screens; Scenarios ~1,800px). Each link scrolls to its section; the one you are reading is marked.
 * Only sections actually on the page are listed. Sticks under the site header and the tab bar. */

export type Section = { id: string; label: string; selectors: string[] };

export default function SectionBar({ sections, label }: { sections: Section[]; label: string }) {
  // starts with every section so the bar is in the first paint (no 49px jump after hydration);
  // the scan below drops the ones this team doesn't have
  const [present, setPresent] = useState<Section[]>(sections);
  const [current, setCurrent] = useState<string | null>(null);
  // tucked under the tab bar while the reader scrolls down, back as soon as they scroll up: the
  // header, tab bar and this bar stacked are ~150px, a fifth of a phone screen
  const [collapsed, setCollapsed] = useState(false);
  const anchor = useRef<HTMLSpanElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  // a 0-height marker where the bar sits in the flow: once it has passed under the header and tab
  // bar, the bar is stuck, and only then may it tuck away (before that it would leave a gap)
  const sentinel = useRef<HTMLSpanElement | null>(null);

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
    let lastY = window.scrollY;
    let travel = 0; // px moved in the current direction, so a jitter of a few px changes nothing
    let active = true;
    const reset = () => {
      lastY = window.scrollY;
      travel = 0;
      setCollapsed(false);
    };
    const direction = (nav: HTMLElement) => {
      const doc = document.documentElement;
      // clamped, so iOS's bounce past either end isn't read as a scroll back
      const y = Math.max(0, Math.min(window.scrollY, doc.scrollHeight - window.innerHeight));
      const dy = y - lastY;
      lastY = y;
      const css = getComputedStyle(doc);
      const stuckAt = (parseFloat(css.getPropertyValue("--sticky-header")) || 0) + (parseFloat(css.getPropertyValue("--sticky-tabs")) || 0);
      const stuck = (sentinel.current?.getBoundingClientRect().top ?? Infinity) <= stuckAt + 1;
      // a keyboard user on one of its buttons keeps it in view
      // (not :has(), which throws on Safari < 15.4 and would freeze the highlight too)
      const a = document.activeElement;
      let focused = false;
      try {
        focused = !!a && nav.contains(a) && a.matches(":focus-visible");
      } catch {}
      if (!stuck || focused || jumpInProgress()) {
        travel = 0;
        setCollapsed(false);
        return;
      }
      travel = Math.sign(dy) === Math.sign(travel) ? travel + dy : dy;
      if (travel > 24) setCollapsed(true);
      else if (travel < -24) setCollapsed(false);
    };
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!live) return;
        const nav = navRef.current;
        // off-screen pane or hidden half: forget the direction, so the bar arrives shown when the
        // pane opens (a tab switch's own scroll isn't the reader scrolling down)
        if (!nav || nav.offsetParent === null || nav.closest("[inert], [hidden]")) {
          active = false;
          reset();
          return;
        }
        if (!active) {
          // first frame on screen again: start counting from here
          active = true;
          reset();
          measure();
          return;
        }
        direction(nav);
        measure();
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
    {/* my-0: the parent's space-y-4 would give this marker a 16px margin, pushing the bar down
        and making "stuck" fire 16px early */}
    <span ref={sentinel} aria-hidden data-section-sentinel className="my-0 block h-0" />
    <nav
      ref={navRef}
      aria-label={label}
      data-sticky
      data-section-bar
      data-collapsed={collapsed ? "true" : "false"}
      // a keyboard user tabbing into the bar gets it back
      onFocus={() => setCollapsed(false)}
      className="sticky z-10 -mx-4 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] motion-safe:transition-transform motion-safe:duration-200"
      style={{
        top: "calc(var(--sticky-header, 0px) + var(--sticky-tabs, 0px))",
        // slides up under the tab bar (z-20), so nothing below it moves
        transform: collapsed ? "translateY(-100%)" : undefined,
        pointerEvents: collapsed ? "none" : undefined,
        // solid enough that the cards scrolling under it can't be read through it
        background: "var(--bg-0)",
      }}
    >
      <ul className="flex gap-1 whitespace-nowrap py-0.5">
        {present.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="min-h-11 rounded-full px-2.5 text-xs font-semibold"
              style={
                current === s.id
                  ? { color: "var(--accent)", background: "color-mix(in srgb, var(--accent) 22%, transparent)" }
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
