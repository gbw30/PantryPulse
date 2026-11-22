// covers: V1-A13
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LocationInspector } from "@/components/overview/location-inspector";
import { networkApi } from "@/lib/network-api";
import { ApiError } from "@/lib/planning-api";
import { example } from "./contract-examples";

const projection = example("LocationProjection");
const network = example("NetworkList").networks.find((n) => n.id === projection.network_id)!;
const location = example("LocationList").locations.find((l) => l.location_id === "P-12")!;
const open = (onClose = vi.fn()) =>
  render(<LocationInspector network={network} forecastRunId={projection.forecast_run_id} location={location} onClose={onClose} />);

beforeEach(() => vi.restoreAllMocks());

it("shows each product in its own unit, unknown days as unknown, and no totals", async () => {
  const read = vi.spyOn(networkApi, "projection").mockResolvedValue(projection);
  open();
  expect(read).toHaveBeenCalledWith(network.id, projection.forecast_run_id, "P-12");
  const region = screen.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  expect(within(region).getByText("Pantry · P-12 · Gainesville, FL · no coordinates, so not on the map")).toBeVisible();

  const water = await within(region).findByRole("table", { name: "WATER-24 in cases" });
  expect(within(water).getAllByRole("columnheader").map((h) => h.textContent))
    .toEqual(["Day", "Target", "Served", "Unmet need", "Expiring unsold"]);
  const unknownDay = within(water).getByRole("row", { name: /Nov 10/ });
  expect(within(unknownDay).getAllByText("unknown")).toHaveLength(4);
  expect(within(region).getByText("Eligible stock now: 21 cases")).toBeVisible();
  expect(within(region).getByText("Donations (forecast, not confirmed): not available for WATER-24.")).toBeVisible();

  const rice = within(region).getByRole("table", { name: "RICE-5 in bags" });
  expect(within(rice).getAllByRole("columnheader").map((h) => h.textContent))
    .toEqual(["Day", "Target", "Served", "Unmet need", "Donations (forecast, not confirmed)"]);
  expect(within(region).getByText("Expiring unsold: not available for RICE-5.")).toBeVisible();
  expect(region).not.toHaveTextContent(/total/i);
  expect(region).toHaveTextContent("Forecasts are projections.");
});

// W5A-10d U2: before the first forecast run, Site details shows the place and its routes, and "No forecast yet" where
// the projected days would go; it never asks for a projection.
it("with no forecast run, shows the place and its routes, No forecast yet, and asks for no projection", () => {
  const read = vi.spyOn(networkApi, "projection");
  const route = example("RouteList").routes[0]; // HUB-N → P-12, a straight-line estimate
  render(<LocationInspector network={network} forecastRunId={null} location={location} onClose={vi.fn()} routes={[route]} label={(id) => `Site ${id}`} />);
  const region = screen.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  expect(within(region).getByText("Pantry · P-12 · Gainesville, FL · no coordinates, so not on the map")).toBeVisible();
  expect(within(region).getByText("No forecast yet", { exact: true })).toBeVisible();
  expect(within(within(region).getByRole("list", { name: "Supply routes" })).getByRole("listitem")).toHaveTextContent("Site HUB-N to Site P-12: 42 mi · 1 day, straight-line estimate");
  expect(within(region).queryByRole("table")).toBeNull();
  expect(within(region).queryByText("Loading the projection…")).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

it("a projection the server can't give yet says so, with a retry, and close hands focus back", async () => {
  vi.spyOn(networkApi, "projection").mockRejectedValueOnce(new ApiError("NOT_IMPLEMENTED", 501)).mockResolvedValueOnce(projection);
  const onClose = vi.fn();
  open(onClose);
  expect(await screen.findByRole("alert")).toHaveTextContent("Projection unavailable (not implemented).");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("table", { name: "WATER-24 in cases" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  expect(onClose).toHaveBeenCalled();
});

// W5-UI02.5 (W4-03 ux-critic #5): the product that sets the location's danger rank comes first, and says so.
it("lists the driving product first and marks it", async () => {
  vi.spyOn(networkApi, "projection").mockResolvedValue(projection);
  render(<LocationInspector network={network} forecastRunId={projection.forecast_run_id} location={location} onClose={vi.fn()} drivingProductId="RICE-5" />);
  const region = screen.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  await within(region).findByRole("table", { name: "RICE-5 in bags" });
  const captions = within(region).getAllByRole("table").map((t) => t.querySelector("caption")?.textContent);
  expect(captions[0]).toMatch(/^RICE-5 in bags/);
  expect(captions[1]).toMatch(/^WATER-24 in cases/);
  expect(within(region).getAllByText("Drives this location's danger rank")).toHaveLength(1);
  expect(within(region).getByRole("table", { name: "RICE-5 in bags" }).closest("[data-driving]")).not.toBeNull();
});

it("Escape anywhere closes the inspector", async () => {
  vi.spyOn(networkApi, "projection").mockResolvedValue(projection);
  const onClose = vi.fn();
  open(onClose);
  await screen.findByRole("table", { name: "WATER-24 in cases" });
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("a product whose basis is sales says it undercounts demand; demand and null products say nothing (W5-UI04)", async () => {
  const [first, second] = projection.products;
  vi.spyOn(networkApi, "projection").mockResolvedValue({ ...projection, products: [{ ...first, basis: "sales" }, { ...second, basis: "demand" }] });
  open();
  const region = screen.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  const sales = await within(region).findByText("Basis: sales (undercounts demand when shelves were empty)");
  expect(within(region).getAllByText(/^Basis:/)).toHaveLength(1);
  const tables = within(region).getAllByRole("table");
  // Under the sales product's own table, before the next product's.
  expect(tables[0].compareDocumentPosition(sales) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(sales.compareDocumentPosition(tables[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

// CR-w5-screens-4: the Overview pluralizes with data-explorer/format (it wrote "boxs", "ozs" and "eachs").
it("names each product's unit in plain English: boxes, oz, each (CR-w5-screens-4)", async () => {
  const [first] = projection.products;
  const products = (["box", "oz", "each"] as const).map((unit, i) => ({ ...first, product_id: `P${i}`, unit, eligible_stock_now: 3 }));
  vi.spyOn(networkApi, "projection").mockResolvedValue({ ...projection, products });
  open();
  const region = screen.getByRole("region", { name: "Site inspector · Archer Road Pantry" });
  await within(region).findByRole("table", { name: "P0 in boxes" });
  expect(within(region).getByRole("table", { name: "P1 in oz" })).toBeInTheDocument();
  expect(within(region).getByRole("table", { name: "P2 in each" })).toBeInTheDocument();
  expect(within(region).getByText("Eligible stock now: 3 boxes")).toBeInTheDocument();
  expect(within(region).getByText("Eligible stock now: 3 oz")).toBeInTheDocument();
  expect(within(region).getByText("Eligible stock now: 3 each")).toBeInTheDocument();
  expect(region.textContent).not.toMatch(/\b(boxs|ozs|eachs)\b/);
});
