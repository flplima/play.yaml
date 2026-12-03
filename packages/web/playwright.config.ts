import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: the built studio (`vite preview`), driven in Chromium
 * with its audio muted. Run `npm run build` first, then `npm run e2e -w @play.yaml/web`.
 * E2E_PORT picks the port, so two runs can share a machine.
 */
const port = Number(process.env.E2E_PORT ?? 4910);

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: `https://localhost:${port}/`,
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 800 },
    launchOptions: { args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: `npx vite preview --port ${port} --strictPort`,
    url: `https://localhost:${port}/`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
