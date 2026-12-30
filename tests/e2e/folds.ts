import type { Page } from "@playwright/test";

/** Opens a closed card (src/app/Fold.tsx, or any <details> with a test id). Safe to call when open. */
export async function openFold(page: Page, testId: string) {
  const fold = page.getByTestId(testId);
  await fold.waitFor();
  if ((await fold.getAttribute("open")) == null) await fold.locator("summary").first().click();
  return fold;
}
