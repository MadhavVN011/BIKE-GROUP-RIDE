import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' }, miniflare: { bindings: { CAPTAIN_CODE: 'TEST-CAPT-CODE' } } })],
  // Named so that `npm test` in the app folder does not pick these up.
  test: { include: ['checks/*.spec.mjs'] },
});
