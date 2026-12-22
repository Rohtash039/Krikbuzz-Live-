// UI tests run in the installed Edge against a throwaway server (tests/ui/server.js).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/ui',
  workers: 1,
  use: { baseURL: 'http://localhost:3210', channel: 'msedge', viewport: { width: 375, height: 812 } },
  webServer: {
    command: 'node tests/ui/server.js',
    url: 'http://localhost:3210/api/health',
    reuseExistingServer: false,
    timeout: 90_000,
  },
});
