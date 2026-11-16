// The comparison last opened for each network in this browser, so the Overview's "See what to do" can open its
// suggested actions (spec §4.14). Storage that is missing, blocked or malformed means none remembered.
const KEY = "pantrypulse.last-comparison";
type Remembered = { comparisonId: string; method: string };

function read(): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function rememberComparison(networkId: string, c: Remembered): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...read(), [networkId]: { comparisonId: c.comparisonId, method: c.method } }));
  } catch {
    // Not remembered; the link falls back to Scenario Lab.
  }
}

export function lastComparison(networkId: string): Remembered | null {
  const entry = read()[networkId] as Partial<Remembered> | null | undefined;
  return typeof entry?.comparisonId === "string" && typeof entry.method === "string" ? { comparisonId: entry.comparisonId, method: entry.method } : null;
}
