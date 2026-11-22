// covers: V1-A20
import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClusterGlyph } from "@/components/overview/atlas-map";
import { DangerBandGlyph } from "@/components/overview/risk-legend";

// W5A-10d U1, WCAG 1.4.11: every band glyph's outer edge (its outline stroke) keeps 3:1 against the map land, the page
// and a card, full strength and faded to 0.75 (a marker off the picked site's routes), in light and dark. The stroke is
// read from the rendered glyph and resolved from globals.css, so the test follows the component and the tokens.
const css = readFileSync(path.resolve(__dirname, "../../src/app/globals.css"), "utf8");
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().toLowerCase()]));
};
const light = block(":root");
const THEMES = { light, dark: { ...light, ...block(".dark") } };

function resolve(tokens: Record<string, string>, value: string): string {
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (!reference) return value;
  expect(tokens[reference[1]], `${reference[1]} is declared`).toBeDefined();
  return resolve(tokens, tokens[reference[1]]);
}
const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const luminance = (channels: number[]) => {
  const [r, g, b] = channels.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** The colour seen where a mark at `alpha` sits on `ground` (browsers composite in sRGB). */
const over = (mark: number[], ground: number[], alpha: number) => mark.map((m, i) => Math.round(alpha * m + (1 - alpha) * ground[i]));

// Where a glyph is drawn: the map's land and a selected list row (tint), the page and the legend under the map (canvas,
// the --background), and a card (surface).
const GROUNDS = ["--pp-tint", "--pp-canvas", "--pp-surface"];
const ALPHAS = [1, 0.75];

const outline = (svg: SVGElement) => {
  const shape = svg.querySelector("path, circle, rect");
  expect(shape, "the glyph draws a shape").not.toBeNull();
  return shape!.getAttribute("stroke") ?? "none";
};
const GLYPHS: [string, () => SVGElement][] = [
  ...(["high", "medium", "low", null] as const).map((band): [string, () => SVGElement] =>
    [`band ${band ?? "not ranked"}`, () => render(<DangerBandGlyph band={band} />).container.querySelector("svg")!]),
  ...(["high", "medium", "low", null] as const).map((band): [string, () => SVGElement] =>
    [`cluster ${band ?? "not ranked"}`, () => render(<ClusterGlyph band={band} count={3} />).container.querySelector("svg")!]),
];

describe("band glyph outline contrast (WCAG 1.4.11)", () => {
  it("the model reproduces W5A-10a's measure of the old triangle fill on light land (2.06 full, 1.72 faded)", () => {
    const fill = rgb(resolve(light, "var(--pp-warning-fill)")), land = rgb(resolve(light, "var(--pp-tint)"));
    expect(contrast(fill, land)).toBeCloseTo(2.06, 2);
    expect(contrast(over(fill, land, 0.75), land)).toBeCloseTo(1.72, 1);
  });

  describe.each(Object.entries(THEMES))("%s theme", (_, tokens) => {
    it.each(GLYPHS)("%s keeps 3:1 on every ground, full and faded", (_name, draw) => {
      const stroke = rgb(resolve(tokens, outline(draw())));
      for (const groundName of GROUNDS) {
        const ground = rgb(resolve(tokens, `var(${groundName})`));
        for (const alpha of ALPHAS) {
          expect(contrast(over(stroke, ground, alpha), ground), `${groundName} at ${alpha}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  });

  it("the not-ranked square is the same glyph in the list, the panel and on the map", () => {
    const svg = render(<DangerBandGlyph band={null} />).container.querySelector("svg")!;
    expect(svg.getAttribute("data-band-shape")).toBe("square");
  });
});
