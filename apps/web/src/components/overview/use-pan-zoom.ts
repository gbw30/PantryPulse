"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

/** Screen = map × k + (x, y); `translate(x y) scale(k)` on the map layer. The identity is the fitted view. */
export type Transform = { x: number; y: number; k: number };
type Point = { x: number; y: number };
type Handler = (event: PointerEvent<HTMLElement>) => void;

/** Spread on the map element. `ref` measures it and adds a non-passive wheel listener (React's is passive). */
export type PointerAndWheelHandlers = {
  ref: (element: HTMLElement | null) => (() => void) | undefined;
  onPointerDown: Handler;
  onPointerMove: Handler;
  onPointerUp: Handler;
  onPointerCancel: Handler;
  style: CSSProperties;
};

export const FITTED: Transform = { x: 0, y: 0, k: 1 };
const FLY_MS = 200; // ART-DIRECTION: panel and view changes run 160–220 ms.
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * Our own pan and zoom (after app/design-lab/page.tsx:124-170): pointer drag, wheel and two-finger
 * pinch, with no map library. A drag never starts on a button, so marker clicks still land.
 */
export function usePanZoom({ minK, maxK }: { minK: number; maxK: number }) {
  const [transform, setTransform] = useState<Transform>(FITTED);
  const latest = useRef(transform);
  const element = useRef<HTMLElement | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const frame = useRef<number | null>(null);
  const target = useRef(transform); // where the last flight goes

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  const apply = useCallback((next: Transform) => {
    latest.current = next;
    setTransform(next);
  }, []);
  /** Zooms by `f` about screen point `at`, then shifts by `shift` (a pinch's midpoint move). */
  const zoomAt = useCallback((f: number, at: Point, shift: Point = { x: 0, y: 0 }) => {
    const t = latest.current;
    const k = clamp(t.k * f, minK, maxK);
    apply({ x: at.x - (at.x - t.x) * (k / t.k) + shift.x, y: at.y - (at.y - t.y) * (k / t.k) + shift.y, k });
  }, [apply, minK, maxK]);
  const local = (p: Point) => {
    const rect = element.current?.getBoundingClientRect();
    return { x: p.x - (rect?.left ?? 0), y: p.y - (rect?.top ?? 0) };
  };
  const centre = () => ({ x: (element.current?.clientWidth ?? 0) / 2, y: (element.current?.clientHeight ?? 0) / 2 });

  useEffect(() => stop, [stop]);

  const ref = useCallback((node: HTMLElement | null) => {
    element.current = node;
    if (!node) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      stop();
      const rect = node.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.002), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [stop, zoomAt]);

  const release: Handler = (event) => {
    pointers.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const bind: PointerAndWheelHandlers = {
    ref,
    style: { touchAction: "none" },
    onPointerDown(event) {
      if ((event.target as Element).closest("button")) return;
      stop();
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove(event) {
      const prev = pointers.current.get(event.pointerId);
      if (!prev) return;
      const next = { x: event.clientX, y: event.clientY };
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
      if (!other) {
        const t = latest.current;
        apply({ ...t, x: t.x + next.x - prev.x, y: t.y + next.y - prev.y });
      } else {
        const before = local({ x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 });
        const after = local({ x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 });
        const spread = Math.hypot(prev.x - other.x, prev.y - other.y);
        zoomAt(spread ? Math.hypot(next.x - other.x, next.y - other.y) / spread : 1, before, { x: after.x - before.x, y: after.y - before.y });
      }
      pointers.current.set(event.pointerId, next);
    },
    onPointerUp: release,
    onPointerCancel: release,
  };

  const zoomBy = (f: number) => { stop(); zoomAt(f, centre()); };
  const panBy = (dx: number, dy: number) => { stop(); const t = latest.current; apply({ ...t, x: t.x + dx, y: t.y + dy }); };
  const fitAll = useCallback(() => { stop(); apply(FITTED); }, [stop, apply]);
  /** Where the view is, or is flying to. Every move makes a new object, so a caller can tell if its own view still holds. */
  const heading = useCallback(() => (frame.current === null ? latest.current : target.current), []);
  /** Puts map point `p` at screen point `at` (default: the element's centre) at zoom `k` (default: the current zoom); one
   *  step under reduced motion or when `instant`. Returns the view it goes to. Stable across renders. */
  const flyTo = useCallback((p: Point, k?: number, at?: Point, instant = false) => {
    stop();
    const from = latest.current;
    const kk = clamp(k ?? from.k, minK, maxK);
    const c = at ?? { x: (element.current?.clientWidth ?? 0) / 2, y: (element.current?.clientHeight ?? 0) / 2 };
    const to = { x: c.x - p.x * kk, y: c.y - p.y * kk, k: kk };
    target.current = to;
    if (instant || reducedMotion()) { apply(to); return to; }
    const start = performance.now();
    const step = (now: number) => {
      const t = clamp((now - start) / FLY_MS, 0, 1);
      const e = 1 - (1 - t) ** 3;
      apply(t === 1 ? to : { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e });
      frame.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    frame.current = requestAnimationFrame(step);
    return to;
  }, [stop, apply, minK, maxK]);
  /** Centres map point `p` at the current zoom, but never zoomed out past the fitted view (k = 1). */
  const centreOn = useCallback((p: Point, instant = false) => flyTo(p, Math.max(latest.current.k, FITTED.k), undefined, instant), [flyTo]);

  return { transform, bind, zoomBy, panBy, fitAll, flyTo, centreOn, heading };
}
