import { goToTab } from "./duelClient";

/* Moving around the long screens: scroll to a section (clear of the sticky header and section bar)
 * and, when it lives on another tab, switch tab first. Shared by the week digest's rows and the
 * section bars. */

/** The first selector present on the page, raised to its panel. */
export function findSection(...selectors: string[]): HTMLElement | null {
  // only on the open tab and half: the others stay mounted but sit off-screen, inert or hidden
  const visible = (x: HTMLElement) => x.offsetParent !== null && !x.closest("[inert], [hidden]");
  const el =
    selectors
      .flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)])
      .find(visible) ?? null;
  // data-section: a section inside a bigger card (Vs the field in the live card) is its own target
  if (el?.hasAttribute("data-section")) return el;
  return el?.closest<HTMLElement>(".panel") ?? el;
}

/** The height of everything that will be stuck to the top once the page has scrolled there: the
 * header, the tab bar and the open screen's section bar. Measured as they will be, not as they are
 * now: before the scroll the section bar isn't stuck yet, and leaving it out landed each section
 * under it. */
export function stickyOffset({ forJump = false }: { forJump?: boolean } = {}): number {
  const css = getComputedStyle(document.documentElement);
  const header = parseFloat(css.getPropertyValue("--sticky-header")) || document.querySelector("header")?.getBoundingClientRect().height || 0;
  const tabs = parseFloat(css.getPropertyValue("--sticky-tabs")) || 0;
  const bar = [...document.querySelectorAll<HTMLElement>("[data-section-bar]")].find(
    (b) => b.offsetParent !== null && !b.closest("[inert], [hidden]"),
  );
  // a bar tucked away under the tab bar (scrolling down) covers nothing, except for a jump: the
  // jump brings it back, so the section must land under it
  const barHeight = bar && (forJump || bar.dataset.collapsed !== "true") ? bar.offsetHeight : 0;
  return header + tabs + barHeight;
}

// a jump's own smooth scroll runs downwards; the section bar must not read it as "the reader is
// scrolling down" and tuck itself away while the reader is looking for where they landed
let jumpUntil = 0;
let jumpTo = 0;
export const jumpInProgress = (): boolean => performance.now() < jumpUntil;
if (typeof window !== "undefined") {
  // ends when the jump has arrived (its target reached, or the page end in the way); a scrollend
  // from an earlier scroll still settling doesn't count. The timeout is the fallback for a long
  // smooth scroll on a browser without scrollend
  window.addEventListener("scrollend", () => {
    if (!jumpInProgress()) return;
    const maxY = document.documentElement.scrollHeight - window.innerHeight;
    if (Math.abs(window.scrollY - Math.min(jumpTo, maxY)) <= 2) jumpUntil = Math.min(jumpUntil, performance.now() + 100);
  });
}

export function scrollToSection(...selectors: string[]): boolean {
  const target = findSection(...selectors);
  if (!target) return false;
  if (target instanceof HTMLDetailsElement) target.open = true; // a jump to a folded card opens it
  let reduce = false;
  try {
    reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {}
  jumpUntil = performance.now() + 2500;
  const top = target.getBoundingClientRect().top + window.scrollY - stickyOffset({ forJump: true }) - 8;
  jumpTo = Math.max(0, top);
  window.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
  // keyboard and screen-reader users land there too
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  return true;
}

let pending = 0;

/** Open another tab, then its section, once the tab's slide has put it on screen. If the section
 * isn't there (no scenarios built, no chip card for this team), stays put and opens `fallback`
 * instead, so the tap still lands somewhere useful. A new jump cancels one still waiting. */
export function goToSection(
  tab: string,
  selectors: string[],
  fallback?: { tab: string; selectors: string[] },
): void {
  clearTimeout(pending);
  if (findSection(...selectors)) {
    scrollToSection(...selectors);
    return;
  }
  // the target renders on the other tab already (all panes are mounted): if it isn't anywhere in
  // the document, the slide won't create it
  if (!selectors.some((s) => document.querySelector(s))) {
    if (fallback) {
      if (findSection(...fallback.selectors)) scrollToSection(...fallback.selectors);
      else goToSection(fallback.tab, fallback.selectors);
    }
    return;
  }
  goToTab(tab);
  let tries = 0;
  const attempt = () => {
    if (scrollToSection(...selectors) || ++tries > 20) return;
    pending = window.setTimeout(attempt, 50);
  };
  pending = window.setTimeout(attempt, 50);
}
