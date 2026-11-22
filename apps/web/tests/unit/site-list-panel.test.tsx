// covers: V1-A13
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SiteListPanel } from "@/components/overview/site-list-panel";
import { buildSiteRows } from "@/components/overview/site-rows";
import { example } from "./contract-examples";

// W5A-10d U3: the list header names the projection's horizon (the rows' and story's day count), never a fixed 7 days.
const ranking = example("DangerRanking");
const locations = example("LocationList").locations;
const show = (days: number | null) => render(
  <SiteListPanel rows={buildSiteRows({ locations, ranking: ranking.rows, hasForecast: true, days })} query="" onQueryChange={vi.fn()}
    sort="danger" onSortChange={vi.fn()} selectedId={null} onSelect={vi.fn()} days={days} />,
);

it.each([[1, "Next 1 day"], [7, "Next 7 days"]] as const)("a horizon of %i reads %s", (days, text) => {
  show(days);
  expect(screen.getByText(text, { exact: true })).toBeVisible();
});

it("while the horizon loads, the header names no number of days", () => {
  show(null);
  expect(screen.getByText("This projection", { exact: true })).toBeVisible();
  expect(screen.queryByText(/\d+ days?/)).toBeNull();
});
