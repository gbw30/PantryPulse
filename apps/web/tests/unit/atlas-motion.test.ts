// covers: V1-A20
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

// The store caches what it read, so each test loads a fresh module: one module load stands for one page view.
const load = async () => {
  vi.resetModules();
  return import("@/components/overview/atlas-motion");
};

beforeEach(() => window.localStorage.clear());

it("the route animation setting defaults to off", async () => {
  const { useRoutesAnimated, ROUTES_ANIMATE_KEY } = await load();
  expect(ROUTES_ANIMATE_KEY).toBe("pp-atlas-routes-animate");
  expect(renderHook(() => useRoutesAnimated()).result.current).toBe(false);
});

it("turning it on stores \"1\", notifies subscribers, and a new page view reads it back", async () => {
  const { setRoutesAnimated, useRoutesAnimated } = await load();
  const { result } = renderHook(() => useRoutesAnimated());
  act(() => setRoutesAnimated(true));
  expect(result.current).toBe(true);
  expect(window.localStorage.getItem("pp-atlas-routes-animate")).toBe("1");
  expect(renderHook(() => useRoutesAnimated()).result.current).toBe(true);

  const next = await load();
  expect(renderHook(() => next.useRoutesAnimated()).result.current).toBe(true);
  act(() => next.setRoutesAnimated(false));
  expect(window.localStorage.getItem("pp-atlas-routes-animate")).toBeNull();
});

it("with storage unavailable it stays off, and turning it on still applies to this page view", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage blocked"); });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage blocked"); });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("storage blocked"); });
  const { setRoutesAnimated, useRoutesAnimated } = await load();
  const { result } = renderHook(() => useRoutesAnimated());
  expect(result.current).toBe(false);
  act(() => setRoutesAnimated(true));
  expect(result.current).toBe(true);
  act(() => setRoutesAnimated(false));
  expect(result.current).toBe(false);
});

it("the pause store is separate from the animate setting", async () => {
  const { setFlowPaused, useFlowPaused, useRoutesAnimated } = await load();
  const paused = renderHook(() => useFlowPaused());
  const animated = renderHook(() => useRoutesAnimated());
  act(() => setFlowPaused(true));
  expect(paused.result.current).toBe(true);
  expect(animated.result.current).toBe(false);
  expect(window.localStorage.getItem("pp-atlas-flow-paused")).toBe("1");
});
