import { defineConfig } from "@playwright/test";

// The console of scripts/launch.sh at http://localhost:8080. scripts/drive.sh sets VERIFY_RUN_ID, so every
// process of one run writes to the same evidence/<run-id>/ directory.
const run = process.env["VERIFY_RUN_ID"] ?? "adhoc";

export default defineConfig({
  testDir: "journeys",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  outputDir: `evidence/${run}/test-results`,
  reporter: [
    ["list"],
    ["html", { outputFolder: `evidence/${run}/report`, open: "never" }],
  ],
  use: {
    baseURL: "http://localhost:8080",
    trace: "on",
    screenshot: "on",
    launchOptions: {
      // The console redirects the browser to the sign-in stand-in by its compose name; it is published on this host.
      args: ["--host-resolver-rules=MAP kubelook-signin 127.0.0.1"],
      executablePath: process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE"] || undefined,
    },
  },
  expect: { timeout: 15_000 },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
