// covers: V1-A13
import { afterEach, describe, expect, it, vi } from "vitest";
import { lastComparison, rememberComparison } from "@/lib/last-comparison";

const KEY = "pantrypulse.last-comparison";
const A = "8b2f4c1e-3a5d-4e6f-9a7b-1c2d3e4f5a60";
const B = "2f6e1d0c-9b8a-4765-8432-10fedcba9876";
const C1 = { comparisonId: "0d9c8b7a-6f5e-4d3c-8b2a-190817263544", method: "EGP_PI_INSPIRED" };

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("last comparison per network", () => {
  it("remembers the comparison last opened for a network", () => {
    rememberComparison(A, C1);
    expect(lastComparison(A)).toEqual(C1);
    rememberComparison(A, { ...C1, method: "CLASSICAL_GP" });
    expect(lastComparison(A)).toEqual({ ...C1, method: "CLASSICAL_GP" });
  });

  it("is null for another network, and one network's comparison doesn't replace another's", () => {
    rememberComparison(A, C1);
    expect(lastComparison(B)).toBeNull();
    rememberComparison(B, { ...C1, method: "CLASSICAL_GP" });
    expect(lastComparison(A)).toEqual(C1);
  });

  it("is null for malformed storage", () => {
    const malformed = ["not json", "null", "[]", "42", JSON.stringify({ [A]: "x" }), JSON.stringify({ [A]: { comparisonId: 3, method: "CLASSICAL_GP" } }),
      JSON.stringify({ [A]: { comparisonId: C1.comparisonId } })];
    for (const stored of malformed) {
      window.localStorage.setItem(KEY, stored);
      expect(lastComparison(A), stored).toBeNull();
    }
  });

  it("remembering over malformed storage starts afresh", () => {
    window.localStorage.setItem(KEY, "not json");
    rememberComparison(A, C1);
    expect(lastComparison(A)).toEqual(C1);
  });

  it("storage that throws means nothing remembered, never an error", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("denied", "SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    expect(() => rememberComparison(A, C1)).not.toThrow();
    expect(lastComparison(A)).toBeNull();
  });
});
