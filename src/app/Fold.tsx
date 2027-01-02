import type { ReactNode } from "react";

/** The one "opens below" arrow: points right when closed, down when open, always before the title.
 * In a <summary> it turns with its own <details>, never an outer one; a button-driven card passes `open`. */
export function FoldArrow({ open }: { open?: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 text-[12px] text-ink-faint transition-transform [details[open]>summary_&]:rotate-90 motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
    >
      &#9656;
    </span>
  );
}

/** A closed card: one 44px row with its answer on the right, the detail a tap away. A jump to it
 * (scrollToSection) opens it. Uncontrolled, so a poll or re-render never closes what was opened. */
export function Fold({
  title,
  summary,
  testId,
  children,
}: {
  title: ReactNode;
  summary?: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  return (
    <details className="panel p-3" data-testid={testId}>
      <summary className="-my-3 flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <span className="flex shrink-0 items-center gap-1.5">
          <FoldArrow />
          <span className="eyebrow">{title}</span>
        </span>
        {summary != null && <span className="min-w-0 truncate text-xs text-ink-soft">{summary}</span>}
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** A "how this works" note behind one line, so the explanation is there without being in the way. */
export function Note({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  return (
    <details className="text-xs leading-snug text-ink-faint" data-testid={testId}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-ink-soft hover:text-ink [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-[var(--accent)]">&#9432;</span>
        {label}
      </summary>
      <div className="pb-1">{children}</div>
    </details>
  );
}
