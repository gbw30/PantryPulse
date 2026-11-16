import { useSyncExternalStore } from "react";
import "./supply-flow.css";

/** The design lab's spring (PP-52 decision 3), shared by markers, drag settle, panels and press feedback. */
export const SPRING = { type: "spring", stiffness: 250, damping: 22 } as const;

/** Press feedback for chips and buttons (a transform, so MotionConfig reducedMotion="user" skips it). */
export const PRESS = { whileTap: { scale: 0.96 }, transition: SPRING } as const;

/**
 * A browser-remembered on/off flag ("1" when on). Storage that is unavailable or blocked reads as off, and a change still
 * applies to this page view. The server render (and first paint) assumes off.
 */
function persistedFlag(key: string) {
  let value: boolean | null = null;
  const listeners = new Set<() => void>();
  const read = () => {
    if (value === null) {
      try {
        value = window.localStorage.getItem(key) === "1";
      } catch {
        value = false;
      }
    }
    return value;
  };
  const set = (next: boolean) => {
    value = next;
    try {
      if (next) window.localStorage.setItem(key, "1");
      else window.localStorage.removeItem(key);
    } catch {
      // Not remembered; the change still applies to this page view.
    }
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const useFlag = () => useSyncExternalStore(subscribe, read, () => false);
  return [set, useFlag] as const;
}

// Pause for the supply-link flow (WCAG 2.2.2; PP-52 #4 kept by Gabriel 2026-11-12). A viewing convenience remembered per
// browser; unavailable storage means the flow plays.
export const FLOW_PAUSE_KEY = "pp-atlas-flow-paused";
const [setPaused, usePaused] = persistedFlag(FLOW_PAUSE_KEY);
export const setFlowPaused = setPaused;
/** Whether the supply-link flow is paused. */
export const useFlowPaused = usePaused;

// Settings → Map → "Animate all supply routes" (spec §4.5, R1): off by default, so nothing loops unless it is chosen.
export const ROUTES_ANIMATE_KEY = "pp-atlas-routes-animate";
const [setAnimated, useAnimated] = persistedFlag(ROUTES_ANIMATE_KEY);
export const setRoutesAnimated: (on: boolean) => void = setAnimated;
/** Whether the map animates every supply route; reduced motion and the pause control still keep it static. */
export const useRoutesAnimated: () => boolean = useAnimated;
