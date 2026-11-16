import type { Page } from "@playwright/test";

// The `next dev` tools badge sits bottom-left and widens when Next reports an issue or a
// "Security Insight" (Next 16.4.3 since a 2026-11 npm advisory), covering bottom-left controls
// such as "Check and import" at max scroll. It is not product UI, so specs that click there hide it.
// shortcut: per-spec guard; upgrade Next or set `devIndicators: false` (lead-only files) to drop it.
export async function hideNextDevOverlay(page: Page) {
  await page.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal{display:none!important}";
      document.head.append(style);
    });
  });
}
