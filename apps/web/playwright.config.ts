import { defineConfig, devices } from "@playwright/test";

const port = process.env.PLAYWRIGHT_PORT ?? "3000";
const baseURL = `http://127.0.0.1:${port}`;
const chromium = { name: "chromium", use: { ...devices["Desktop Chrome"] } };

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  // Connected runs share one API: it queues at most 2 jobs per kind and allows 5 sign-ins a minute (W4-02).
  workers: process.env.PP_RUN_CONNECTED === "1" ? 2 : undefined,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  // Connected runs sign in with the presenter password, which a trace would keep (CR-w3-web-2). CI's
  // connected step sets PP_E2E_PRODUCTION; the local runner (tests/e2e/connected/run-e2e.sh) sets PP_RUN_CONNECTED.
  use: { baseURL, trace: process.env.PP_E2E_PRODUCTION === "1" || process.env.PP_RUN_CONNECTED === "1" ? "off" : "retain-on-failure" },
  // The canary is one serial chain of about 58 s of real sign-in timeouts. Projects start in this order, so listed first
  // it runs beside the other specs; in file order it starts late and the other workers wait for it at the end.
  // Both share one name so that --project=chromium still runs every test. Connected runs keep file order: there the
  // canary spaces out the real sign-ins, which the API limits.
  projects: process.env.PP_RUN_CONNECTED === "1" ? [chromium] : [
    { ...chromium, testMatch: "sign-in-canary.spec.ts" },
    { ...chromium, testIgnore: "sign-in-canary.spec.ts" },
  ],
  webServer: {
    command: `npm run ${process.env.PP_E2E_PRODUCTION === "1" ? "start" : "dev"} -- --port ${port}`,
    url: baseURL,
    // A connected run never reuses a server: a leftover one serves a stale build (W4-03; run-e2e.sh checks the port first).
    reuseExistingServer: !process.env.CI && process.env.PP_RUN_CONNECTED !== "1",
    timeout: 120_000,
  },
});

