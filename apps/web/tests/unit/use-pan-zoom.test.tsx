// covers: V1-A20
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePanZoom } from "@/components/overview/use-pan-zoom";

const VIEW = { width: 800, height: 600 };

function sizedDiv() {
  const div = document.createElement("div");
  Object.defineProperty(div, "clientWidth", { value: VIEW.width });
  Object.defineProperty(div, "clientHeight", { value: VIEW.height });
  return div;
}

function reducedMotion(on: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: on && query.includes("prefers-reduced-motion: reduce"), media: query, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  }));
}

function Probe({ withButton = false }: { withButton?: boolean }) {
  const { transform, bind } = usePanZoom({ minK: 0.5, maxK: 8 });
  return (
    <div data-testid="map" data-t={JSON.stringify(transform)} {...bind}>
      {withButton ? <button type="button">Marker</button> : null}
    </div>
  );
}
const shown = () => JSON.parse(screen.getByTestId("map").dataset.t!) as { x: number; y: number; k: number };

afterEach(() => { vi.useRealTimers(); });

describe("usePanZoom", () => {
  it("starts at the fitted view and zoomBy clamps k to [minK, maxK]", () => {
    const { result } = renderHook(() => usePanZoom({ minK: 1, maxK: 8 }));
    expect(result.current.transform).toEqual({ x: 0, y: 0, k: 1 });
    act(() => result.current.zoomBy(100));
    expect(result.current.transform.k).toBe(8);
    act(() => result.current.zoomBy(0.0001));
    expect(result.current.transform.k).toBe(1);
  });

  it("zoomBy keeps the viewport centre still, and fitAll restores the first view", () => {
    const { result } = renderHook(() => usePanZoom({ minK: 1, maxK: 8 }));
    act(() => { result.current.bind.ref(sizedDiv()); });
    act(() => result.current.zoomBy(2));
    expect(result.current.transform).toEqual({ x: -400, y: -300, k: 2 });
    act(() => result.current.fitAll());
    expect(result.current.transform).toEqual({ x: 0, y: 0, k: 1 });
  });

  it("panBy moves the view by screen pixels at any zoom (for arrow keys)", () => {
    const { result } = renderHook(() => usePanZoom({ minK: 1, maxK: 8 }));
    act(() => result.current.zoomBy(2));
    act(() => result.current.panBy(40, -20));
    expect(result.current.transform).toEqual({ x: 40, y: -20, k: 2 });
  });

  it("flyTo under reduced motion sets the transform in one step", () => {
    reducedMotion(true);
    const { result } = renderHook(() => usePanZoom({ minK: 1, maxK: 8 }));
    act(() => { result.current.bind.ref(sizedDiv()); });
    act(() => result.current.flyTo({ x: 100, y: 50 }, 4));
    expect(result.current.transform).toEqual({ x: 400 - 100 * 4, y: 300 - 50 * 4, k: 4 });
  });

  it("centreOn centres a map point at the current zoom, never zoomed out past the fitted view", () => {
    reducedMotion(true);
    const { result } = renderHook(() => usePanZoom({ minK: 0.5, maxK: 8 }));
    act(() => { result.current.bind.ref(sizedDiv()); });
    act(() => result.current.zoomBy(0.5)); // zoomed out past the fit
    act(() => result.current.centreOn({ x: 100, y: 50 }));
    expect(result.current.transform).toEqual({ x: 400 - 100, y: 300 - 50, k: 1 });
    act(() => result.current.zoomBy(3));
    act(() => result.current.centreOn({ x: 100, y: 50 }));
    expect(result.current.transform).toEqual({ x: 400 - 300, y: 300 - 150, k: 3 });
  });

  it("flyTo and centreOn keep their identity across renders, so an effect can depend on them", () => {
    const { result, rerender } = renderHook(() => usePanZoom({ minK: 0.5, maxK: 8 }));
    const { flyTo, centreOn } = result.current;
    act(() => result.current.zoomBy(2));
    rerender();
    expect(result.current.flyTo).toBe(flyTo);
    expect(result.current.centreOn).toBe(centreOn);
  });

  it("flyTo with motion allowed moves over a short finite animation and ends on the target", () => {
    reducedMotion(false);
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    const { result } = renderHook(() => usePanZoom({ minK: 1, maxK: 8 }));
    act(() => { result.current.bind.ref(sizedDiv()); });
    act(() => result.current.flyTo({ x: 100, y: 50 }, 4));
    expect(result.current.transform).not.toEqual({ x: 0, y: 100, k: 4 });
    act(() => { vi.advanceTimersByTime(300); });
    expect(result.current.transform).toEqual({ x: 0, y: 100, k: 4 });
  });

  it("pans with a pointer drag and stops when the pointer is released", () => {
    render(<Probe />);
    const map = screen.getByTestId("map");
    fireEvent.pointerDown(map, { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(map, { pointerId: 1, clientX: 30, clientY: 25 });
    fireEvent.pointerUp(map, { pointerId: 1, clientX: 30, clientY: 25 });
    fireEvent.pointerMove(map, { pointerId: 1, clientX: 90, clientY: 90 });
    expect(shown()).toEqual({ x: 20, y: 15, k: 1 });
  });

  it("zooms with the wheel around the cursor and stops the page scrolling", () => {
    render(<Probe />);
    const map = screen.getByTestId("map");
    const wheel = new WheelEvent("wheel", { deltaY: -200, clientX: 200, clientY: 100, bubbles: true, cancelable: true });
    act(() => { map.dispatchEvent(wheel); });
    expect(wheel.defaultPrevented).toBe(true);
    const t = shown();
    expect(t.k).toBeGreaterThan(1);
    // The map point under the cursor stays under it.
    expect((200 - t.x) / t.k).toBeCloseTo(200, 6);
    expect((100 - t.y) / t.k).toBeCloseTo(100, 6);
  });

  it("zooms with a two-finger pinch around the fingers", () => {
    render(<Probe />);
    const map = screen.getByTestId("map");
    fireEvent.pointerDown(map, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerDown(map, { pointerId: 2, clientX: 200, clientY: 100 });
    fireEvent.pointerMove(map, { pointerId: 2, clientX: 300, clientY: 100 });
    expect(shown()).toEqual({ x: -100, y: -100, k: 2 });
  });

  it("does not start a drag from a button inside the map, so marker clicks still land", () => {
    render(<Probe withButton />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Marker" }), { pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(screen.getByTestId("map"), { pointerId: 1, clientX: 60, clientY: 60 });
    expect(shown()).toEqual({ x: 0, y: 0, k: 1 });
  });
});
