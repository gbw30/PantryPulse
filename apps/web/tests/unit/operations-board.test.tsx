// covers: V1-A20
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { fixtureSnapshot } from "@/components/data-explorer/fixture";
import { OperationsBoard } from "@/components/data-explorer/operations";

it("each site card's Inventory & Lots link reads as a pill outline button, not a menu tab", () => {
  render(<OperationsBoard snapshot={fixtureSnapshot(401)} productId={null} />);
  const links = screen.getAllByRole("link", { name: "Inventory & Lots" });
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    expect(link.getAttribute("href")).toMatch(/^\/data\/inventory/);
    const classes = link.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["rounded-full", "border"]));
    // The menu tab's look (min-h-11, 3 px underline slot) is what made it stop reading as a link.
    expect(classes).not.toContain("min-h-11");
    expect(classes).not.toContain("border-b-[3px]");
  }
});
