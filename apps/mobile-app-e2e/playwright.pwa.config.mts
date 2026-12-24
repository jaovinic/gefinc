import { defineConfig, devices } from '@playwright/test';
import { workspaceRoot } from '@nx/devkit';

/**
 * E2E do PWA: abre o build otimizado com service worker (`mobile-app:build:pwa-e2e`). Os arquivos são servidos
 * pelo próprio teste (`src-pwa/static-server.ts`), que pode ser derrubado para simular a falta de rede.
 */
export default defineConfig({
  testDir: './src-pwa',
  outputDir: '../../dist/.playwright/apps/mobile-app-e2e/pwa-test-output',
  // Um servidor de arquivos só, na porta 8100 (a única do app liberada no CORS local).
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env['CI'] ? 'line' : 'list',
  use: {
    baseURL: 'http://localhost:8100',
    trace: 'retain-on-failure',
    colorScheme: 'dark',
  },
  // No Linux sobe a API sozinho; no Windows suba antes, à mão (o `exec ./mvnw` não roda no `cmd`).
  webServer: {
    command:
      'docker compose up -d --wait && cd apps/api-server && exec ./mvnw -B spring-boot:run '
      + '-Dspring-boot.run.fork=false -Dspring-boot.run.profiles=local',
    url: 'http://localhost:8080/api/v1/actuator/health',
    reuseExistingServer: true,
    timeout: 240_000,
    cwd: workspaceRoot,
  },
  projects: [{ name: 'mobile-chrome', use: { ...devices['Pixel 7'] } }],
});
