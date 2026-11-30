import { defineConfig, devices } from '@playwright/test';

// The web build stands in for the phone UI (react-native-web). Native export is not covered here.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { ...devices['iPhone 13'], browserName: 'chromium', baseURL: 'http://127.0.0.1:8099', trace: 'off' },
  webServer: { command: 'python3 -m http.server 8099 --bind 127.0.0.1 --directory dist', url: 'http://127.0.0.1:8099', reuseExistingServer: true },
});
