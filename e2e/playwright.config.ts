import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  outputDir: "results/artifacts",
  fullyParallel: true,
  workers: 2,
  forbidOnly: true,
  // No retries: a test that passes the second time is a bug in the test or in the app.
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "results/report", open: "never" }], ["json", { outputFile: "results/results.json" }]],
  use: { baseURL: process.env.WEB_URL ?? "http://localhost:39412", screenshot: "on", trace: "retain-on-failure", locale: "en-US" },
});
